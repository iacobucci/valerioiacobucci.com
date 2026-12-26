'use server';

import { isAuthorized } from "@/auth";
import fs from 'fs';
import path from 'path';
import { execSync, spawnSync } from 'child_process';
import { revalidatePath } from "next/cache";
import sharp from 'sharp';
import matter from 'gray-matter';
import { invalidateTodoCache } from "../todo-cache";
import { invalidateLinksCache } from "../links";
import { ensureNotebooksExistInMdx, invalidateNotebookCache } from "../notebooks";
import { invalidateCVCache } from "../cv";
import { getContentRoot, resolveContentPath } from "../content-path";
import { CONTENT_PATH, resolveAndValidatePath, extractZipSafely } from "./editor-utils";

export interface FileNode {
  name: string;
  path: string;
  type: 'file' | 'directory';
  children?: FileNode[];
  size?: number;
  isDraft?: boolean;
  date?: string;
  mtime?: number;
}

export async function listContentAction(): Promise<FileNode[]> {
  if (!(await isAuthorized())) {
    throw new Error("Unauthorized");
  }

  function getTree(dirPath: string): FileNode[] {
    if (!fs.existsSync(dirPath)) return [];
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    
    return entries
      .filter(entry => entry.name !== '.git' && entry.name !== 'node_modules')
      .map(entry => {
        const fullPath = path.join(dirPath, entry.name);
        const relativePath = path.relative(CONTENT_PATH, fullPath);
        
        if (entry.isDirectory()) {
          const dirStats = fs.statSync(fullPath);
          const children = getTree(fullPath);
          const hasDraft = children.some(child => child.isDraft);
          let dirDate: string | undefined = undefined;
          let maxMtime = dirStats.mtimeMs;
          children.forEach(child => {
            if (child.date && (!dirDate || new Date(child.date).getTime() > new Date(dirDate).getTime())) {
              dirDate = child.date;
            }
            if (child.mtime && child.mtime > maxMtime) {
              maxMtime = child.mtime;
            }
          });
          return {
            name: entry.name,
            path: relativePath,
            type: 'directory' as const,
            children,
            isDraft: hasDraft,
            date: dirDate,
            mtime: maxMtime
          };
        } else {
          const stats = fs.statSync(fullPath);
          let isDraft = false;
          let fileDate: string | undefined = undefined;
          if (entry.name.endsWith('.mdx')) {
            try {
              const content = fs.readFileSync(fullPath, 'utf8');
              const { data } = matter(content);
              isDraft = !!data.draft;
              if (data.date) {
                fileDate = data.date instanceof Date ? data.date.toISOString() : String(data.date);
              }
            } catch {
              // Ignore parse errors
            }
          }
          return {
            name: entry.name,
            path: relativePath,
            type: 'file' as const,
            size: stats.size,
            isDraft,
            date: fileDate,
            mtime: stats.mtimeMs
          };
        }
      })
      .sort((a, b) => {
        // 'public' directory always first
        if ((a.name === 'public' || a.name === 'apps') && a.type === 'directory') return -1;
        if ((b.name === 'public' || b.name === 'apps') && b.type === 'directory') return 1;

        if (a.type === b.type) return a.name.localeCompare(b.name);
        return a.type === 'directory' ? -1 : 1;
      });
  }

  return getTree(CONTENT_PATH);
}

export async function getContentAction(relativeFilePath: string) {
  if (!(await isAuthorized())) {
    throw new Error("Unauthorized");
  }

  const fullPath = resolveAndValidatePath(relativeFilePath);
  if (!fs.existsSync(fullPath)) throw new Error("File not found");

  return fs.readFileSync(fullPath, 'utf8');
}

export async function saveContentAction(relativeFilePath: string, content: string) {
  if (!(await isAuthorized())) {
    throw new Error("Unauthorized");
  }

  const fullPath = resolveAndValidatePath(relativeFilePath);

  console.log('saveContentAction:', relativeFilePath);
  fs.writeFileSync(fullPath, content, 'utf8');
  
  const todoPath = resolveContentPath('todo.txt');
  if (fullPath === todoPath || relativeFilePath === 'todo.txt' || relativeFilePath === '/todo.txt') {
    console.log('Invalidating TODO cache...');
    invalidateTodoCache();
  }

  const linksPath = resolveContentPath('links.json');
  if (fullPath === linksPath || relativeFilePath === 'links.json' || relativeFilePath === '/links.json') {
    console.log('Invalidating Links cache...');
    invalidateLinksCache();
  }

  if (relativeFilePath.endsWith('.json')) {
    invalidateNotebookCache(fullPath);
  }

  if (relativeFilePath.includes('cv/') || relativeFilePath.endsWith('cv')) {
    console.log('Invalidating CV cache...');
    invalidateCVCache();
  }

  // If saving an MDX article, ensure any referenced <Notebook src="..." /> files exist
  let createdNotebooks: string[] = [];
  if (relativeFilePath.endsWith('.mdx')) {
    const articleSlug = path.dirname(relativeFilePath).replace(/^\/+/, '');
    createdNotebooks = ensureNotebooksExistInMdx(content, articleSlug);
  }

  revalidatePath("/", "layout");
  return { success: true, createdNotebooks };
}

export async function uploadFileAction(formData: FormData) {
  if (!(await isAuthorized())) {
    throw new Error("Unauthorized");
  }

  const relativeDirPath = formData.get('dir') as string;
  const file = formData.get('file') as File;
  
  if (!file) throw new Error("No file uploaded");

  const dirPath = resolveAndValidatePath(relativeDirPath);
  
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }

  const safeFileName = path.basename(file.name);
  if (!safeFileName || safeFileName === '.' || safeFileName === '..') {
    throw new Error("Invalid file name");
  }

  const fullPath = resolveAndValidatePath(path.relative(CONTENT_PATH, path.join(dirPath, safeFileName)));

  const buffer = Buffer.from(await file.arrayBuffer());
  
  fs.writeFileSync(fullPath, buffer);
  return { success: true };
}

export async function deleteFileAction(relativeFilePath: string) {
  if (!(await isAuthorized())) {
    throw new Error("Unauthorized");
  }

  const fullPath = resolveAndValidatePath(relativeFilePath);

  if (fs.statSync(fullPath).isDirectory()) {
    fs.rmSync(fullPath, { recursive: true, force: true });
  } else {
    fs.unlinkSync(fullPath);
  }
  
  return { success: true };
}

export async function renameFileAction(oldRelativePath: string, newName: string) {
  if (!(await isAuthorized())) {
    throw new Error("Unauthorized");
  }

  if (!newName || newName.includes('/') || newName.includes('\\') || newName === '.' || newName === '..') {
    throw new Error("Invalid new name");
  }

  const oldFullPath = resolveAndValidatePath(oldRelativePath);
  const newFullPath = resolveAndValidatePath(path.relative(CONTENT_PATH, path.join(path.dirname(oldFullPath), newName)));

  fs.renameSync(oldFullPath, newFullPath);
  return { success: true };
}

export async function moveFileAction(oldRelativePath: string, newParentRelativePath: string) {
  if (!(await isAuthorized())) {
    throw new Error("Unauthorized");
  }

  const oldFullPath = resolveAndValidatePath(oldRelativePath);
  const newParentFullPath = resolveAndValidatePath(newParentRelativePath);
  const newFullPath = resolveAndValidatePath(
    path.relative(CONTENT_PATH, path.join(newParentFullPath, path.basename(oldFullPath)))
  );

  fs.renameSync(oldFullPath, newFullPath);
  return { success: true };
}

export async function downloadDirectoryAction(relativeDirPath: string) {
  if (!(await isAuthorized())) {
    throw new Error("Unauthorized");
  }

  const fullPath = resolveAndValidatePath(relativeDirPath);
  const zipPath = path.join('/tmp', `download-${Date.now()}.zip`);

  try {
    // -r recursive, -j junk paths (don't include parent dirs) -> actually we want the folder content
    // We cd into the parent and zip the folder name
    const parentDir = path.dirname(fullPath);
    const folderName = path.basename(fullPath);
    
    spawnSync('zip', ['-r', zipPath, folderName], { cwd: parentDir });
    
    const buffer = fs.readFileSync(zipPath);
    fs.unlinkSync(zipPath);
    
    return { 
      success: true, 
      data: buffer.toString('base64'), 
      fileName: `${folderName}.zip` 
    };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

export async function uploadZipAction(formData: FormData) {
  if (!(await isAuthorized())) {
    throw new Error("Unauthorized");
  }

  const relativeParentPath = formData.get('dir') as string;
  const file = formData.get('file') as File;
  
  if (!file) throw new Error("No file uploaded");

  const parentPath = resolveAndValidatePath(relativeParentPath);
  const zipPath = path.join('/tmp', `upload-${Date.now()}-${Math.random().toString(36).slice(2)}.zip`);

  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    fs.writeFileSync(zipPath, buffer, { mode: 0o600 });
    
    extractZipSafely(zipPath, parentPath);
    
    return { success: true };
  } catch (error: unknown) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  } finally {
    if (fs.existsSync(zipPath)) {
      try {
        fs.unlinkSync(zipPath);
      } catch {}
    }
  }
}

export async function getTagsAction() {
  if (!(await isAuthorized())) {
    throw new Error("Unauthorized");
  }

  const tags = new Set<string>();
  
  function scan(dir: string) {
    if (!fs.existsSync(dir)) return;
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== '.git' && entry.name !== 'node_modules') {
          scan(fullPath);
        }
      } else if (entry.name.endsWith('.mdx')) {
        try {
          const content = fs.readFileSync(fullPath, 'utf8');
          const { data } = matter(content);
          if (Array.isArray(data.tags)) {
            data.tags.forEach(t => {
              const tag = String(t).trim().toLowerCase();
              if (tag) tags.add(tag);
            });
          }
        } catch (error: any) {}
      } else if (entry.name === 'projects.json') {
        try {
          const content = fs.readFileSync(fullPath, 'utf8');
          const data = JSON.parse(content);
          const projectList: any[] = Array.isArray(data) 
            ? data 
            : [...(Array.isArray(data.sources) ? data.sources : []), ...(Array.isArray(data.forks) ? data.forks : [])];
          projectList.forEach(project => {
            if (Array.isArray(project.tech)) {
              project.tech.forEach((t: any) => {
                const tag = String(t).trim().toLowerCase();
                if (tag) tags.add(tag);
              });
            }
          });
        } catch (error: any) {}
      }
    }
  }

  scan(CONTENT_PATH);
  return Array.from(tags).sort();
}

export async function duplicateAction(relativeFilePath: string) {
  if (!(await isAuthorized())) {
    throw new Error("Unauthorized");
  }

  const fullPath = resolveAndValidatePath(relativeFilePath);
  const dir = path.dirname(fullPath);
  const ext = path.extname(fullPath);
  const baseName = path.basename(fullPath, ext);
  
  let newName = `${baseName}_copy${ext}`;
  let newPath = path.join(dir, newName);
  
  // Ensure unique name
  let counter = 1;
  while (fs.existsSync(newPath)) {
    newName = `${baseName}_copy_${counter}${ext}`;
    newPath = path.join(dir, newName);
    counter++;
  }

  if (fs.statSync(fullPath).isDirectory()) {
    fs.cpSync(fullPath, newPath, { recursive: true });
  } else {
    fs.copyFileSync(fullPath, newPath);
  }
  
  return { success: true };
}

export async function compressImageAction(relativeFilePath: string) {
  if (!(await isAuthorized())) {
    throw new Error("Unauthorized");
  }

  const fullPath = resolveAndValidatePath(relativeFilePath);

  const ext = path.extname(fullPath);
  const base = fullPath.slice(0, -ext.length);
  const isWebp = ext.toLowerCase() === '.webp';
  const outputPath = isWebp ? `${base}-compressed.webp` : `${base}.webp`;

  await sharp(fullPath)
    .webp({ quality: 80 })
    .toFile(outputPath);

  return { success: true, newPath: path.relative(CONTENT_PATH, outputPath) };
}

export async function createDirectoryAction(relativeDirPath: string) {
  if (!(await isAuthorized())) {
    throw new Error("Unauthorized");
  }

  const fullPath = resolveAndValidatePath(relativeDirPath);

  fs.mkdirSync(fullPath, { recursive: true });
  return { success: true };
}

export async function createFileAction(relativeFilePath: string, content: string = '') {
  if (!(await isAuthorized())) {
    throw new Error("Unauthorized");
  }

  const fullPath = resolveAndValidatePath(relativeFilePath);
  if (fs.existsSync(fullPath)) {
    throw new Error("File already exists");
  }

  fs.writeFileSync(fullPath, content, 'utf8');
  return { success: true };
}

export async function createPostAction(slug: string, title: string, description: string) {
  if (!(await isAuthorized())) {
    throw new Error("Unauthorized");
  }

  const postDir = resolveAndValidatePath(slug);
  if (postDir === CONTENT_PATH) {
    throw new Error("Invalid post slug");
  }
  if (fs.existsSync(postDir)) {
    throw new Error("Post with this slug already exists");
  }

  fs.mkdirSync(postDir, { recursive: true });

  const date = new Date().toISOString();
  const template = `---
title: "${title}"
description: "${description}"
date: "${date}"
draft: true
reviewed: true
tags: []
---

Write your content here...
`;

  const filePath = path.join(postDir, 'en.mdx');
  fs.writeFileSync(filePath, template, 'utf8');

  revalidatePath("/", "layout");
  return { success: true, path: `${slug}/en.mdx` };
}

async function generateTranslationWithGemini(prompt: string, apiKey: string): Promise<string> {
  const candidateModels = [
    process.env.GEMINI_MODEL,
    'gemini-flash-lite-latest',
    'gemini-3.5-flash-lite',
    'gemini-3.8-flash',
    'gemini-flash-latest',
  ].filter(Boolean) as string[];

  // Deduplicate while preserving priority order
  const modelsToTry = Array.from(new Set(candidateModels));
  let lastError: Error | null = null;

  for (const model of modelsToTry) {
    const maxAttempts = 2;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const response = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ parts: [{ text: prompt }] }],
              generationConfig: {
                temperature: 0.1,
              },
            }),
          }
        );

        if (!response.ok) {
          const errorData = await response.json().catch(() => ({}));
          const errorMessage =
            errorData.error?.message || `HTTP ${response.status} ${response.statusText}`;
          lastError = new Error(`[${model}] ${errorMessage}`);

          // For transient rate limit (429) or high demand / temporary unavailability (503), retry
          if ((response.status === 429 || response.status === 503) && attempt < maxAttempts) {
            await new Promise((resolve) => setTimeout(resolve, 800 * attempt));
            continue;
          }

          // Move to next candidate model in fallback chain
          break;
        }

        const result = await response.json();
        const translatedText = result.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!translatedText) {
          lastError = new Error(`[${model}] Translation failed: Empty response`);
          break;
        }

        return translatedText;
      } catch (err: unknown) {
        lastError = err instanceof Error ? err : new Error(String(err));
        if (attempt < maxAttempts) {
          await new Promise((resolve) => setTimeout(resolve, 800 * attempt));
          continue;
        }
        break;
      }
    }
  }

  throw lastError || new Error('All translation models failed');
}

export async function translateContentAction(relativePath: string, targetLocale: string) {
  if (!(await isAuthorized())) {
    throw new Error("Unauthorized");
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured in environment variables.");
  }

  if (!/^[a-zA-Z]{2,5}$/.test(targetLocale)) {
    throw new Error("Invalid target locale");
  }

  const fullPath = resolveAndValidatePath(relativePath);
  if (!fs.existsSync(fullPath)) {
    throw new Error("Source file not found");
  }

  const sourceContent = fs.readFileSync(fullPath, 'utf8');
  const dirPath = path.dirname(fullPath);
  
  // Naming convention: locale.mdx
  const targetPath = resolveAndValidatePath(path.relative(CONTENT_PATH, path.join(dirPath, `${targetLocale}.mdx`)));
  const sourceLocale = path.basename(fullPath, '.mdx');

  const { data, content } = matter(sourceContent);

  const prompt = `You are a professional translator. Translate the following content from ${sourceLocale} to ${targetLocale}.
Keep all Markdown formatting, links, and code blocks exactly as they are.
Translate the frontmatter 'title' and 'description' if they exist.
If the content is in MDX, preserve all components and their props.
Return ONLY the translated document with its frontmatter.

Document:
---
title: ${data.title || ''}
description: ${data.description || ''}
---
${content}`;

  try {
    let translatedText = await generateTranslationWithGemini(prompt, apiKey);

    // Clean markdown blocks if Gemini wrapped them
    translatedText = translatedText
      .trim()
      .replace(/^```(?:markdown)?\r?\n/, '')
      .replace(/\r?\n```\s*$/, '');

    // Merge translated frontmatter with original fields (tags, date, cover, etc.)
    const { data: translatedData, content: translatedBody } = matter(translatedText);
    
    const finalData = {
      ...data,
      title: translatedData.title || data.title,
      description: translatedData.description || data.description,
      reviewed: false,
    };

    const finalContent = matter.stringify(translatedBody, finalData);
    fs.writeFileSync(targetPath, finalContent);

    revalidatePath('/', 'layout');
    return { success: true, path: path.relative(CONTENT_PATH, targetPath) };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return { success: false, error: message };
  }
}

export async function checkTranslationFilesAction(relativePath: string) {
  if (!(await isAuthorized())) {
    throw new Error("Unauthorized");
  }

  const fullPath = resolveAndValidatePath(relativePath);
  const dirPath = path.dirname(fullPath);
  const locales = ['en', 'it', 'nl'];
  
  const results: Record<string, boolean> = {};
  for (const locale of locales) {
    const targetPath = path.join(dirPath, `${locale}.mdx`);
    results[locale] = fs.existsSync(targetPath);
  }
  
  return results;
}

function getGitEnv() {
  const env = { ...process.env };
  delete env.GITHUB_TOKEN;
  delete env.GH_TOKEN;
  const scriptPath = '/home/valerio/script';
  if (!env.PATH) {
    env.PATH = `${scriptPath}:/usr/local/bin:/usr/bin:/bin`;
  } else if (!env.PATH.includes(scriptPath)) {
    env.PATH = `${env.PATH}:${scriptPath}`;
  }
  return env;
}

export async function getGitStatusAction() {
  if (!(await isAuthorized())) {
    throw new Error("Unauthorized");
  }

  try {
    const gitEnv = getGitEnv();
    const status = execSync('git -C content status --short', { encoding: 'utf8', env: gitEnv });
    const diff = execSync('git -C content diff --stat', { encoding: 'utf8', env: gitEnv });
    let hash = '';
    try {
      hash = execSync('git -C content rev-parse --short HEAD', { encoding: 'utf8', env: gitEnv }).trim();
    } catch {}

    // Check for unmerged/conflicted files
    let conflictedFiles: string[] = [];
    try {
      const unmerged = execSync('git -C content diff --name-only --diff-filter=U', { encoding: 'utf8', env: gitEnv }).trim();
      conflictedFiles = unmerged ? unmerged.split('\n').map(s => s.trim()).filter(Boolean) : [];
    } catch {}

    let isMerging = false;
    let isRebasing = false;
    try {
      const gitDir = execSync('git -C content rev-parse --git-dir', { encoding: 'utf8', env: gitEnv }).trim();
      const resolvedGitDir = path.isAbsolute(gitDir) ? gitDir : path.resolve(CONTENT_PATH, gitDir);
      isMerging = fs.existsSync(path.join(resolvedGitDir, 'MERGE_HEAD'));
      isRebasing = fs.existsSync(path.join(resolvedGitDir, 'rebase-merge')) || fs.existsSync(path.join(resolvedGitDir, 'rebase-apply'));
    } catch {}

    const hasConflicts = conflictedFiles.length > 0 || isMerging || isRebasing;

    return { 
      success: true, 
      status, 
      diff, 
      hash,
      hasConflicts,
      conflictedFiles,
      isMerging,
      isRebasing
    };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

export async function gitResolveConflictAction(filePath: string, resolution: 'ours' | 'theirs' | 'mark-resolved') {
  if (!(await isAuthorized())) {
    throw new Error("Unauthorized");
  }

  try {
    const validatedFullPath = resolveAndValidatePath(filePath);
    const cleanRelPath = path.relative(CONTENT_PATH, validatedFullPath);
    if (!cleanRelPath || cleanRelPath.startsWith('..') || cleanRelPath.startsWith('-')) {
      throw new Error("Invalid conflict file path");
    }

    const gitEnv = getGitEnv();
    const runGit = (args: string[]) => {
      const res = spawnSync('git', ['-C', 'content', ...args], { env: gitEnv, encoding: 'utf8' });
      if (res.status !== 0) {
        throw new Error(res.stderr?.trim() || res.stdout?.trim() || `git ${args[0]} failed`);
      }
    };

    if (resolution === 'ours') {
      runGit(['checkout', '--ours', '--', cleanRelPath]);
      runGit(['add', '--', cleanRelPath]);
    } else if (resolution === 'theirs') {
      runGit(['checkout', '--theirs', '--', cleanRelPath]);
      runGit(['add', '--', cleanRelPath]);
    } else if (resolution === 'mark-resolved') {
      runGit(['add', '--', cleanRelPath]);
    } else {
      throw new Error("Invalid conflict resolution mode");
    }
    return { success: true };
  } catch (error: unknown) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export async function gitAbortConflictAction() {
  if (!(await isAuthorized())) {
    throw new Error("Unauthorized");
  }

  try {
    const gitEnv = getGitEnv();
    try {
      execSync('git -C content merge --abort', { env: gitEnv, stdio: 'pipe' });
      return { success: true };
    } catch {}

    try {
      execSync('git -C content rebase --abort', { env: gitEnv, stdio: 'pipe' });
      return { success: true };
    } catch {}

    execSync('git -C content reset --hard HEAD', { env: gitEnv, stdio: 'pipe' });
    return { success: true };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

export async function gitCompleteConflictAction() {
  if (!(await isAuthorized())) {
    throw new Error("Unauthorized");
  }

  try {
    const gitEnv = getGitEnv();
    // Check if there are still conflicted files
    const unmerged = execSync('git -C content diff --name-only --diff-filter=U', { encoding: 'utf8', env: gitEnv }).trim();
    if (unmerged) {
      const files = unmerged.split('\n').filter(Boolean);
      return { success: false, error: `Unresolved conflicts remaining in: ${files.join(', ')}` };
    }

    let isRebasing = false;
    try {
      const gitDir = execSync('git -C content rev-parse --git-dir', { encoding: 'utf8', env: gitEnv }).trim();
      const resolvedGitDir = path.isAbsolute(gitDir) ? gitDir : path.resolve(CONTENT_PATH, gitDir);
      isRebasing = fs.existsSync(path.join(resolvedGitDir, 'rebase-merge')) || fs.existsSync(path.join(resolvedGitDir, 'rebase-apply'));
    } catch {}

    if (isRebasing) {
      const res = spawnSync('git', ['-C', 'content', 'rebase', '--continue'], {
        encoding: 'utf8',
        env: { ...gitEnv, GIT_EDITOR: 'true' }
      });
      if (res.status !== 0) {
        return { success: false, error: res.stderr || res.stdout || 'Rebase continue failed' };
      }
    } else {
      spawnSync('git', ['-C', 'content', 'commit', '-m', 'Resolved merge conflicts'], {
        encoding: 'utf8',
        env: gitEnv
      });
    }
    return { success: true };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

export async function getGitRemoteAction() {
  if (!(await isAuthorized())) {
    return { success: false, error: "Non autorizzato" };
  }

  try {
    const gitEnv = getGitEnv();
    let rootOriginUrl = '';
    try {
      rootOriginUrl = execSync('git remote get-url origin', { encoding: 'utf8', env: gitEnv, stdio: ['pipe', 'pipe', 'ignore'] }).trim();
    } catch (e: any) {
      return { 
        success: false, 
        error: `Errore nel recupero remote 'origin': ${e.message || 'Remote origin non trovato'}` 
      };
    }

    if (!rootOriginUrl) {
      return { success: false, error: "Remote 'origin' non impostato." };
    }

    let rockUrl = '';
    try {
      rockUrl = execSync('git remote get-url rock', { encoding: 'utf8', env: gitEnv, stdio: ['pipe', 'pipe', 'ignore'] }).trim();
    } catch {}

    let githubUrl = '';
    try {
      githubUrl = execSync('git remote get-url github', { encoding: 'utf8', env: gitEnv, stdio: ['pipe', 'pipe', 'ignore'] }).trim();
    } catch {}

    let currentRemote = 'unknown';
    if (rockUrl && rootOriginUrl === rockUrl) {
      currentRemote = 'rock';
    } else if (githubUrl && rootOriginUrl === githubUrl) {
      currentRemote = 'github';
    } else if (rootOriginUrl.includes('github.com') || rootOriginUrl.includes('github')) {
      currentRemote = 'github';
    } else if (rootOriginUrl.includes('rock')) {
      currentRemote = 'rock';
    } else {
      currentRemote = rootOriginUrl;
    }

    return { 
      success: true, 
      remote: currentRemote, 
      originUrl: rootOriginUrl,
      githubUrl,
      rockUrl 
    };
  } catch (error: any) {
    return { success: false, error: `Errore durante il recupero dei remote git: ${error.message}` };
  }
}

export async function gitSwitchRemoteAction() {
  if (!(await isAuthorized())) {
    return { success: false, error: "Non autorizzato" };
  }

  try {
    const outputs: string[] = [];
    const gitEnv = getGitEnv();

    // Switch remote on root repository
    const rootResult = spawnSync('switch', [], { 
      cwd: process.cwd(), 
      encoding: 'utf8',
      env: gitEnv
    });

    if (rootResult.status !== 0) {
      const err = rootResult.stderr?.trim() || rootResult.stdout?.trim() || `Codice di uscita ${rootResult.status}`;
      return { success: false, error: `Errore switch repository principale: ${err}` };
    }
    if (rootResult.stdout) {
      outputs.push(`Root: ${rootResult.stdout.trim()}`);
    }

    // Switch remote on content repository if present
    const contentDir = getContentRoot();
    if (fs.existsSync(path.join(contentDir, '.git'))) {
      const contentResult = spawnSync('switch', [], { 
        cwd: contentDir, 
        encoding: 'utf8',
        env: gitEnv
      });

      if (contentResult.status !== 0) {
        const err = contentResult.stderr?.trim() || contentResult.stdout?.trim() || `Codice di uscita ${contentResult.status}`;
        return { success: false, error: `Errore switch repository content: ${err}` };
      }
      if (contentResult.stdout) {
        outputs.push(`Content: ${contentResult.stdout.trim()}`);
      }
    }

    const remoteResult = await getGitRemoteAction();
    if (!remoteResult.success) {
      return { 
        success: false, 
        error: `Switch completato ma fallita la verifica del remote: ${remoteResult.error}`,
        output: outputs.join(' | ') 
      };
    }

    return { 
      success: true, 
      remote: remoteResult.remote, 
      originUrl: remoteResult.originUrl,
      output: outputs.join(' | ') 
    };
  } catch (error: any) {
    return { success: false, error: `Errore imprevisto durante lo switch: ${error.message}` };
  }
}

export async function gitCommitAction(message: string) {
  if (!(await isAuthorized())) {
    throw new Error("Unauthorized");
  }

  try {
    const gitEnv = getGitEnv();
    spawnSync('git', ['-C', 'content', 'add', '.'], { stdio: 'inherit', env: gitEnv });
    const result = spawnSync('git', ['-C', 'content', 'commit', '-m', message], { 
      encoding: 'utf8',
      env: gitEnv 
    });
    
    if (result.status !== 0) {
      const err = result.stderr?.trim() || result.stdout?.trim() || `Exit status ${result.status}`;
      throw new Error(`Git commit failed: ${err}`);
    }
    
    return { success: true };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

export async function gitPushAction() {
  if (!(await isAuthorized())) {
    throw new Error("Unauthorized");
  }

  try {
    const gitEnv = getGitEnv();
    const result = spawnSync('git', ['-C', 'content', 'push'], { 
      encoding: 'utf8',
      env: gitEnv 
    });
    if (result.status !== 0) {
      const err = result.stderr?.trim() || result.stdout?.trim() || `Exit status ${result.status}`;
      return { success: false, error: `Git push failed: ${err}` };
    }
    return { success: true };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

export async function gitPullAction() {
  if (!(await isAuthorized())) {
    throw new Error("Unauthorized");
  }

  try {
    const gitEnv = getGitEnv();
    // Using rebase for a cleaner history in a single-user workflow
    const result = spawnSync('git', ['-C', 'content', 'pull', '--rebase'], { 
      encoding: 'utf8',
      env: gitEnv 
    });
    if (result.status !== 0) {
      const err = result.stderr?.trim() || result.stdout?.trim() || `Exit status ${result.status}`;
      return { 
        success: false, 
        error: "Pull failed. You might have local conflicts or changes that need stashing.",
        details: err 
      };
    }
    return { success: true };
  } catch (error: any) {
    return { 
      success: false, 
      error: "Pull failed. You might have local conflicts or changes that need stashing.",
      details: error.message 
    };
  }
}

export async function gitStashAction() {
  if (!(await isAuthorized())) {
    throw new Error("Unauthorized");
  }

  try {
    const gitEnv = getGitEnv();
    spawnSync('git', ['-C', 'content', 'stash'], { stdio: 'inherit', env: gitEnv });
    return { success: true };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

export async function gitStashPopAction() {
  if (!(await isAuthorized())) {
    throw new Error("Unauthorized");
  }

  try {
    const gitEnv = getGitEnv();
    const result = spawnSync('git', ['-C', 'content', 'stash', 'pop'], { 
      encoding: 'utf8',
      env: gitEnv 
    });
    if (result.status !== 0) {
      const err = result.stderr?.trim() || result.stdout?.trim() || `Exit status ${result.status}`;
      return { success: false, error: `Stash pop failed: ${err}` };
    }
    return { success: true };
  } catch (error: any) {
    return { success: false, error: "Stash pop failed. You might have conflicts with your current changes." };
  }
}

export async function gitResetAction() {
  if (!(await isAuthorized())) {
    throw new Error("Unauthorized");
  }

  try {
    const gitEnv = getGitEnv();
    // Hard reset to the last committed state to recover from messy states
    spawnSync('git', ['-C', 'content', 'reset', '--hard'], { stdio: 'inherit', env: gitEnv });
    return { success: true };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

export async function restartServiceAction() {
  if (!(await isAuthorized())) {
    throw new Error("Unauthorized");
  }

  try {
    execSync('systemctl --user restart valerioiacobucci.com');
    return { success: true };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

export async function getDeployStatusAction() {
  if (!(await isAuthorized())) {
    throw new Error("Unauthorized");
  }

  const UPDATE_SERVICE = 'update-valerioiacobucci.com.service';
  try {
    const isActive = execSync(`systemctl --user is-active ${UPDATE_SERVICE}`, { encoding: 'utf8' }).trim();
    const status = execSync(`systemctl --user status ${UPDATE_SERVICE} --no-pager`, { encoding: 'utf8' });
    const logs = execSync(`journalctl --user -u ${UPDATE_SERVICE} -n 20 --no-pager`, { encoding: 'utf8' });
    
    return { 
      success: true, 
      isActive: isActive === 'active' || isActive === 'activating',
      status,
      logs 
    };
  } catch (error: any) {
    return { success: false, error: "Service not running or not found", details: error.message };
  }
}

export async function triggerDeployAction() {
  if (!(await isAuthorized())) {
    throw new Error("Unauthorized");
  }

  try {
    const updateScript = path.join(process.cwd(), 'scripts', 'update.sh');
    if (!fs.existsSync(updateScript)) throw new Error("Update script not found");
    
    const res = spawnSync('bash', [updateScript, '--setup'], { stdio: 'inherit' });
    if (res.status !== 0) {
      throw new Error(`Deploy setup exited with status ${res.status}`);
    }
    return { success: true };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

export async function publishContentAction() {
  // Mantengo questa funzione per compatibilità ma la rifattorizzo per usare le nuove
  const commit = await gitCommitAction("Update from web editor");
  if (!commit.success && !commit.error.includes("nothing to commit")) return commit;
  
  const push = await gitPushAction();
  if (!push.success) return push;
  
  return triggerDeployAction();
}

export async function getArticleWritingTimeAction(slug: string): Promise<number> {
  if (!(await isAuthorized())) {
    throw new Error("Unauthorized");
  }
  const { getArticleWritingTime } = await import('@/lib/article-time');
  return getArticleWritingTime(slug);
}

export async function recordArticleWritingHeartbeatAction(slug: string, activeSeconds: number): Promise<number> {
  if (!(await isAuthorized())) {
    throw new Error("Unauthorized");
  }
  const { recordArticleWritingHeartbeat } = await import('@/lib/article-time');
  return recordArticleWritingHeartbeat(slug, activeSeconds);
}

