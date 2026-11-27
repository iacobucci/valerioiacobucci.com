import fs from 'fs';
import path from 'path';

// We import the JSON statically only to let Turbopack/Webpack track it for HMR in development.
// In production, we ignore this and read from the filesystem to allow runtime updates.
import projectsDataHMR from '../../content/projects.json';

export interface Project {
	title: string;
	github_repo: string;
	website_url?: string;
	tech: string[];
	selected?: boolean;
	isFork?: boolean;
}

export interface ProjectsData {
	sources: Project[];
	forks: Project[];
}

export type { Project as ProjectType };

export interface ProjectGitHubData extends Project {
	description: string;
	stars: number;
	forks: number;
	commits: number;
	last_commit: string;
	github_url: string;
	language?: string;
	error?: string;
}

const REPO_SLUG_REGEX = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export function isValidGitHubRepo(repo: string): boolean {
	if (typeof repo !== 'string' || repo.length < 3 || repo.length > 200) {
		return false;
	}
	if (!REPO_SLUG_REGEX.test(repo) || repo.includes('..')) {
		return false;
	}
	const [owner, name] = repo.split('/');
	if (!owner || !name || owner === '.' || name === '.') {
		return false;
	}
	return true;
}

// In-memory cache for projects.json (Production only)
let cachedProjectsCategorized: { sources: Project[]; forks: Project[] } | null = null;
let lastProjectsMtime: number = 0;

function normalizeProjectList(items: unknown, isFork: boolean): Project[] {
	if (!Array.isArray(items)) return [];
	return items
		.filter((p): p is Project => Boolean(p && typeof p === 'object' && 'github_repo' in p))
		.map((p) => ({ ...p, isFork }));
}

export function parseProjectsData(data: unknown): { sources: Project[]; forks: Project[] } {
	if (Array.isArray(data)) {
		return {
			sources: normalizeProjectList(data, false),
			forks: []
		};
	}
	if (data && typeof data === 'object') {
		const obj = data as { sources?: unknown; forks?: unknown };
		return {
			sources: normalizeProjectList(obj.sources, false),
			forks: normalizeProjectList(obj.forks, true),
		};
	}
	return { sources: [], forks: [] };
}

export function getProjectsCategorized(): { sources: Project[]; forks: Project[] } {
	if (process.env.NODE_ENV === 'development') {
		return parseProjectsData(projectsDataHMR);
	}

	try {
		const projectsPath = path.join(process.cwd(), 'content', 'projects.json');
		const stats = fs.statSync(projectsPath);
		const mtime = stats.mtimeMs;

		if (cachedProjectsCategorized && mtime === lastProjectsMtime) {
			return cachedProjectsCategorized;
		}

		const fileContent = fs.readFileSync(projectsPath, 'utf8');
		const parsed: unknown = JSON.parse(fileContent);
		cachedProjectsCategorized = parseProjectsData(parsed);
		lastProjectsMtime = mtime;
		return cachedProjectsCategorized;
	} catch (error) {
		console.error('Error reading projects.json:', error);
		return cachedProjectsCategorized || { sources: [], forks: [] };
	}
}

/**
 * Loads all projects (sources + forks) with in-memory caching and HMR support.
 */
export function getProjects(): Project[] {
	const { sources, forks } = getProjectsCategorized();
	return [...sources, ...forks];
}

export function isConfiguredProject(repo: string): boolean {
	if (!isValidGitHubRepo(repo)) return false;
	const target = repo.toLowerCase();
	return getProjects().some((p) => p.github_repo.toLowerCase() === target);
}

// Bounded in-memory cache for GitHub data with per-entry TTL
const CACHE_TTL = 3600 * 1000; // 1 hour in milliseconds
const MAX_PROJECTS_CACHE = 200;
const projectsCache = new Map<string, { data: Partial<ProjectGitHubData>; fetchedAt: number }>();

async function fetchGitHubData(repo: string, useServerToken: boolean): Promise<Partial<ProjectGitHubData>> {
	if (!isValidGitHubRepo(repo)) {
		return { description: '', github_url: 'https://github.com', error: 'Invalid repository' };
	}

	const [owner, name] = repo.split('/');
	const encodedRepo = `${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;

	try {
		const res = await fetch(`https://api.github.com/repos/${encodedRepo}`, {
			headers: {
				'Accept': 'application/vnd.github.v3+json',
				...(useServerToken && process.env.GITHUB_TOKEN
					? { 'Authorization': `token ${process.env.GITHUB_TOKEN}` }
					: {})
			},
			next: { revalidate: 3600 }
		});

		if (!res.ok) {
			console.error(`Failed to fetch data for ${repo}: ${res.statusText}`);
			return {
				github_url: `https://github.com/${encodedRepo}`,
				error: res.status === 403 ? 'Rate limit exceeded' : res.statusText
			};
		}

		const data = await res.json();

		if (data.private === true) {
			return {
				github_url: `https://github.com/${encodedRepo}`,
				error: 'Repository is private'
			};
		}

		const result: Partial<ProjectGitHubData> = {
			title: data.name,
			description: data.description ?? '',
			stars: data.stargazers_count,
			forks: data.forks_count,
			github_url: data.html_url,
			language: data.language,
			last_commit: data.pushed_at
		};

		if (typeof data.homepage === 'string' && /^https?:\/\//i.test(data.homepage)) {
			result.website_url = data.homepage;
		}

		return result;
	} catch (error) {
		console.error(`Error fetching GitHub data for ${repo}:`, error);
		return {
			description: '',
			github_url: `https://github.com/${encodedRepo}`,
			error: 'Network error'
		};
	}
}

/**
 * Gets GitHub data for a specific repo, serving from bounded cache if available.
 */
export async function getGitHubData(repo: string): Promise<Partial<ProjectGitHubData>> {
	if (!isValidGitHubRepo(repo)) {
		return { error: 'Invalid repository' };
	}

	const key = repo.toLowerCase();
	const now = Date.now();
	const cached = projectsCache.get(key);
	if (cached && now - cached.fetchedAt <= CACHE_TTL) {
		return cached.data;
	}

	const configured = isConfiguredProject(repo);
	const data = await fetchGitHubData(repo, configured);

	if (projectsCache.size >= MAX_PROJECTS_CACHE) {
		const oldest = projectsCache.keys().next().value;
		if (oldest !== undefined) {
			projectsCache.delete(oldest);
		}
	}
	projectsCache.set(key, { data, fetchedAt: now });
	return data;
}

/**
 * Gets a single project by its repo name, fetching from GitHub if needed.
 */
export async function getProjectByRepo(repo: string): Promise<ProjectGitHubData | null> {
	if (!isValidGitHubRepo(repo)) return null;

	const projects = getProjects();
	const existingProject = projects.find(p => p.github_repo.toLowerCase() === repo.toLowerCase());
	
	const githubData = await getGitHubData(repo);
	if (githubData.error && !existingProject) return null;

	return {
		// Defaults
		description: '',
		stars: 0,
		forks: 0,
		commits: 0,
		last_commit: '',
		github_url: `https://github.com/${repo}`,
		
		// GitHub Data
		...githubData,
		
		// Local config overrides
		...(existingProject || {}),
		
		// Computed / Fallback logic for complex fields
		title: existingProject?.title ?? githubData.title ?? repo.split('/').pop() ?? repo,
		tech: existingProject?.tech ?? (githubData.language ? [githubData.language] : []),
		github_repo: existingProject?.github_repo ?? repo,
	} as ProjectGitHubData;
}

/**
 * Gets all projects with their GitHub data.
 */
export async function getProjectsWithGitHubData(): Promise<ProjectGitHubData[]> {
	const projects = getProjects();
	const projectsWithData = await Promise.all(
		projects.map(async (project) => {
			const githubData = await getGitHubData(project.github_repo);
			return {
				...githubData,
				...project,
				description: githubData.description ?? '',
				stars: githubData.stars ?? 0,
				forks: githubData.forks ?? 0,
				commits: githubData.commits ?? 0,
				last_commit: githubData.last_commit ?? '',
				github_url: githubData.github_url ?? `https://github.com/${project.github_repo}`
			} as ProjectGitHubData;
		})
	);

	return projectsWithData;
}

/**
 * Gets selected projects with their GitHub data.
 */
export async function getSelectedProjects(): Promise<ProjectGitHubData[]> {
	const projects = getProjects();
	const selectedProjects = projects.filter(p => p.selected);
	
	const projectsWithData = await Promise.all(
		selectedProjects.map(async (project) => {
			const githubData = await getGitHubData(project.github_repo);
			return {
				...githubData,
				...project,
				description: githubData.description ?? '',
				stars: githubData.stars ?? 0,
				forks: githubData.forks ?? 0,
				commits: githubData.commits ?? 0,
				last_commit: githubData.last_commit ?? '',
				github_url: githubData.github_url ?? `https://github.com/${project.github_repo}`
			} as ProjectGitHubData;
		})
	);

	return projectsWithData;
}
