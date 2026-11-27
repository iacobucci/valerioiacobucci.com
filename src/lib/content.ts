import fs from 'fs';
import path from 'path';
import matter from 'gray-matter';

const extension = "mdx";
const SAFE_LOCALE_REGEX = /^[a-zA-Z0-9_-]{1,16}$/;

export interface ContentMetadata {
  slug: string;
  type: string;
  title: string;
  category?: string;
  categories?: string[];
  date?: string;
  updated?: string;
  readingTime?: number;
  tags?: string[];
  content: string;
  order?: number;
  description?: string;
  cover?: string;
  isFallback: boolean;
  language: string;
  draft?: boolean;
  preview?: boolean;
  preview_passcode?: string;
  selected?: boolean;
  reviewed?: boolean;
  /* eslint-disable @typescript-eslint/no-explicit-any */
  song?: any;
  music?: any;
  /* eslint-enable @typescript-eslint/no-explicit-any */
  [key: string]: unknown;
}

// In-memory cache for production
const contentCache = new Map<string, { data: ContentMetadata, mtime: number }>();

function calculateReadingTime(content: string): number {
  const wordsPerMinute = 200;
  const words = content.trim().split(/\s+/).length;
  return Math.ceil(words / wordsPerMinute);
}

function resolveInsideContentRoot(segments: string[]): string | null {
  if (segments.some((s) => typeof s !== 'string' || !s || s.includes('\0') || s.includes('..'))) {
    return null;
  }
  const contentRoot = path.resolve(process.cwd(), 'content');
  const candidate = path.resolve(contentRoot, ...segments);
  if (candidate !== contentRoot && !candidate.startsWith(contentRoot + path.sep)) {
    return null;
  }
  if (fs.existsSync(contentRoot) && fs.existsSync(candidate)) {
    try {
      const realRoot = fs.realpathSync(contentRoot);
      const realCandidate = fs.realpathSync(candidate);
      if (realCandidate !== realRoot && !realCandidate.startsWith(realRoot + path.sep)) {
        return null;
      }
    } catch {
      return null;
    }
  }
  return candidate;
}

export async function getPost(type: string, locale: string, slug: string): Promise<ContentMetadata | null> {
  if (typeof type !== 'string' || typeof locale !== 'string' || typeof slug !== 'string') {
    return null;
  }
  if (!SAFE_LOCALE_REGEX.test(locale) || slug.length > 256) {
    return null;
  }

  const contentDir = type === 'blog'
    ? resolveInsideContentRoot([slug])
    : resolveInsideContentRoot([type, slug]);

  if (!contentDir || !fs.existsSync(contentDir) || !fs.statSync(contentDir).isDirectory()) {
    return null;
  }

  let filePath = path.resolve(contentDir, `${locale}.${extension}`);
  if (!filePath.startsWith(contentDir + path.sep)) {
    return null;
  }

  let actualLocale = locale;

  if (!fs.existsSync(filePath)) {
    // Try English
    const enPath = path.resolve(contentDir, `en.${extension}`);
    if (fs.existsSync(enPath)) {
      filePath = enPath;
      actualLocale = 'en';
    } else {
      // Try any mdx file
      const files = fs.readdirSync(contentDir).filter(f => f.endsWith(`.${extension}`) && !f.includes('..'));
      if (files.length > 0) {
        filePath = path.resolve(contentDir, files[0]);
        actualLocale = files[0].replace(`.${extension}`, "");
      } else {
        return null;
      }
    }
  }

  // Ensure target file does not escape content root via symlink
  try {
    const realRoot = fs.realpathSync(path.resolve(process.cwd(), 'content'));
    const realFile = fs.realpathSync(filePath);
    if (!realFile.startsWith(realRoot + path.sep)) {
      return null;
    }
  } catch {
    return null;
  }

  // HMR Support in Development
  if (process.env.NODE_ENV === 'development') {
    try {
      if (type === 'blog') {
        await import(`../../content/${slug}/${actualLocale}.mdx`);
      } else {
        await import(`../../content/${type}/${slug}/${actualLocale}.mdx`);
      }
    } catch {
      // We don't actually need the import to succeed, just to be tracked.
    }
  }

  // Production Cache Logic
  try {
    const stats = fs.statSync(filePath);
    const mtime = stats.mtimeMs;
    const cached = contentCache.get(filePath);

    if (cached && cached.mtime === mtime) {
      return { 
        ...cached.data, 
        isFallback: cached.data.language !== locale 
      };
    }

    const fileContents = fs.readFileSync(filePath, 'utf8');
    const { data, content } = matter(fileContents);

    const parts = slug.split('/');
    const category = parts.length > 1 ? parts.slice(0, -1).join('/') : undefined;
    const categories = parts.length > 1 ? parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join('/')) : undefined;

    const postData: ContentMetadata = {
      ...data,
      slug,
      type,
      category,
      categories,
      isFallback: actualLocale !== locale,
      language: actualLocale,
      title: data.title || parts[parts.length - 1],
      date: data.date ? (data.date instanceof Date ? data.date.toISOString() : data.date) : undefined,
      updated: data.updated ? (data.updated instanceof Date ? data.updated.toISOString() : data.updated) : undefined,
      readingTime: calculateReadingTime(content),
      tags: data.tags || [],
      content,
      draft: data.draft === true,
      preview: data.preview === true,
      preview_passcode: data.preview_passcode ? String(data.preview_passcode) : undefined,
      selected: data.selected === true,
      reviewed: data.reviewed !== undefined ? data.reviewed === true : (actualLocale === 'en')
    };

    contentCache.set(filePath, { data: postData, mtime });
    return postData;
  } catch (error) {
    console.error(`Error loading post ${slug}:`, error);
    return null;
  }
}

function findArticleSlugs(baseDir: string, currentDir = baseDir): string[] {
  if (!fs.existsSync(currentDir)) return [];
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });

  // If currentDir (other than baseDir) contains any .mdx file, treat currentDir as an article
  if (currentDir !== baseDir && entries.some(e => !e.isDirectory() && e.name.endsWith(`.${extension}`))) {
    return [path.relative(baseDir, currentDir)];
  }

  const slugs: string[] = [];
  for (const entry of entries) {
    if (entry.isDirectory() && entry.name !== '.git' && entry.name !== 'node_modules' && entry.name !== 'public' && entry.name !== 'apps') {
      const subPath = path.join(currentDir, entry.name);
      slugs.push(...findArticleSlugs(baseDir, subPath));
    }
  }
  return slugs;
}

export async function getPosts(type: string, locale: string, includeDrafts = false): Promise<ContentMetadata[]> {
  if (typeof type !== 'string' || typeof locale !== 'string' || !SAFE_LOCALE_REGEX.test(locale)) {
    return [];
  }

  const contentDir = type === 'blog'
    ? path.resolve(process.cwd(), 'content')
    : resolveInsideContentRoot([type]);
  
  if (!contentDir || !fs.existsSync(contentDir)) {
    return [];
  }

  const slugs = type === 'blog'
    ? findArticleSlugs(contentDir)
    : fs.readdirSync(contentDir).filter(file => {
        const fullPath = path.join(contentDir, file);
        return fs.statSync(fullPath).isDirectory();
      });

  const allContent = await Promise.all(slugs.map(async (slug) => {
    return await getPost(type, locale, slug);
  }));

  return allContent
    .filter((content): content is ContentMetadata => content !== null)
    .filter((content) => includeDrafts || process.env.NODE_ENV === 'development' || !content.draft);
}
