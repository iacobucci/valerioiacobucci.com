'use server';

import { serialize } from 'next-mdx-remote/serialize';
import remarkGfm from 'remark-gfm';
import rehypePrettyCode from 'rehype-pretty-code';
import { rehypeMermaid } from '../mdx';
import { isAuthorized } from '@/auth';
import { isConfiguredProject, isValidGitHubRepo } from '@/lib/projects';

const MAX_README_BYTES = 512 * 1024;

function isSafeRawGitHubUrl(rawUrl: unknown): rawUrl is string {
  if (typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && parsed.hostname === 'raw.githubusercontent.com';
  } catch {
    return false;
  }
}

export async function getProjectReadmeAction(repo: string) {
  try {
    if (!isValidGitHubRepo(repo)) {
      return { success: false, error: 'Invalid repository identifier' };
    }

    const authorized = await isAuthorized();
    const configured = isConfiguredProject(repo);
    if (!authorized && !configured) {
      return { success: false, error: 'Project not found' };
    }

    const [owner, name] = repo.split('/');
    const encodedRepo = `${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;

    // 1. Fetch repo visibility first when using token so private repos are never exposed publicly
    if (!authorized && process.env.GITHUB_TOKEN) {
      const repoMetaRes = await fetch(`https://api.github.com/repos/${encodedRepo}`, {
        headers: {
          'Accept': 'application/vnd.github.v3+json',
          'Authorization': `token ${process.env.GITHUB_TOKEN}`,
        },
        next: { revalidate: 3600 }
      });
      if (!repoMetaRes.ok) {
        throw new Error(`Failed to verify repository ${repo}`);
      }
      const repoMeta = await repoMetaRes.json();
      if (repoMeta.private === true) {
        return { success: false, error: 'Project not found' };
      }
    }

    // 2. Fetch README metadata to get the download URL
    const res = await fetch(`https://api.github.com/repos/${encodedRepo}/readme`, {
      headers: {
        'Accept': 'application/vnd.github.v3+json',
        ...((configured || authorized) && process.env.GITHUB_TOKEN
          ? { 'Authorization': `token ${process.env.GITHUB_TOKEN}` }
          : {})
      },
      next: { revalidate: 3600 }
    });

    if (!res.ok) {
      throw new Error(`Failed to fetch README metadata for ${repo}`);
    }

    const data = await res.json();
    const downloadUrl = data.download_url;

    if (!isSafeRawGitHubUrl(downloadUrl)) {
      throw new Error('Unexpected README download URL');
    }

    // 3. Fetch the raw content
    const contentRes = await fetch(downloadUrl, { redirect: 'error' });
    if (!contentRes.ok) {
      throw new Error(`Failed to fetch raw README for ${repo}`);
    }

    const rawMarkdown = (await contentRes.text()).slice(0, MAX_README_BYTES);

    // 4. Pre-process to resolve relative paths in both Markdown and HTML syntax
    let processedMarkdown = rawMarkdown;

    // Fix Markdown images: ![alt](path)
    processedMarkdown = processedMarkdown.replace(
      /!\[([^\]]*)\]\((?!https?:\/\/|\/)([^)]+)\)/g,
      (_match, alt, relPath) => {
        const cleanPath = relPath.startsWith('./') ? relPath.slice(2) : relPath;
        return `![${alt}](https://raw.githubusercontent.com/${encodedRepo}/master/${cleanPath})`;
      }
    );

    // Fix Markdown links: [text](path)
    processedMarkdown = processedMarkdown.replace(
      /\[([^\]]*)\]\((?!https?:\/\/|\/|#)([^)]+)\)/g,
      (_match, text, relPath) => {
        const cleanPath = relPath.startsWith('./') ? relPath.slice(2) : relPath;
        return `[${text}](https://github.com/${encodedRepo}/blob/master/${cleanPath})`;
      }
    );

    // Fix HTML images: <img ... src="./path" ... >
    processedMarkdown = processedMarkdown.replace(
      /<img([^>]+)src=["'](?!https?:\/\/|\/)([^"']+)["']([^>]*)>/gi,
      (_match, before, src, after) => {
        const cleanPath = src.startsWith('./') ? src.slice(2) : src;
        const absoluteSrc = `https://raw.githubusercontent.com/${encodedRepo}/master/${cleanPath}`;
        return `<img${before}src="${absoluteSrc}"${after}>`;
      }
    );

    // Fix HTML links: <a ... href="./path" ... >
    processedMarkdown = processedMarkdown.replace(
      /<a([^>]+)href=["'](?!https?:\/\/|\/|#)([^"']+)["']([^>]*)>/gi,
      (_match, before, href, after) => {
        const cleanPath = href.startsWith('./') ? href.slice(2) : href;
        const absoluteHref = `https://github.com/${encodedRepo}/blob/master/${cleanPath}`;
        return `<a${before}href="${absoluteHref}"${after}>`;
      }
    );

    // 5. Serialize to MDX with a fallback to plain MD if it fails
    let mdxSource;
    try {
      mdxSource = await serialize(processedMarkdown, {
        mdxOptions: {
          remarkPlugins: [remarkGfm],
          rehypePlugins: [
            rehypeMermaid,
            [
              rehypePrettyCode,
              {
                theme: {
                  dark: 'github-dark',
                  light: 'github-light',
                },
                keepBackground: false,
              },
            ],
          ],
          format: 'mdx',
        },
      });
    } catch (serializeError) {
      console.warn(`MDX serialization failed for ${repo}, falling back to MD format:`, serializeError);
      mdxSource = await serialize(processedMarkdown, {
        mdxOptions: {
          remarkPlugins: [remarkGfm],
          rehypePlugins: [
            rehypeMermaid,
            [
              rehypePrettyCode,
              {
                theme: {
                  dark: 'github-dark',
                  light: 'github-light',
                },
                keepBackground: false,
              },
            ],
          ],
          format: 'md',
        },
      });
    }

    return { success: true, mdxSource };
  } catch (error: unknown) {
    console.error('Error in getProjectReadmeAction:', error);
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}
