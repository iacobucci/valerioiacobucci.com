'use server';

import { serialize } from 'next-mdx-remote/serialize';
import remarkGfm from 'remark-gfm';
import rehypePrettyCode from 'rehype-pretty-code';
import { rehypeMermaid } from '../mdx';
import { getProjectByRepo, isConfiguredProject, isValidGitHubRepo } from '@/lib/projects';
import { getMicroblogPost } from '@/lib/microblog';
import { getPost, type ContentMetadata } from '@/lib/content';
import { isAuthorized } from '@/auth';

const MAX_MDX_PREVIEW_BYTES = 512 * 1024;

export async function serializeMdxAction(content: string) {
  if (!(await isAuthorized())) {
    return { success: false, error: 'Unauthorized' };
  }
  if (typeof content !== 'string' || content.length > MAX_MDX_PREVIEW_BYTES) {
    return { success: false, error: 'MDX content exceeds maximum preview size' };
  }

  try {
    const mdxSource = await serialize(content, {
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
              keepBackground: true,
            },
          ],
        ],
      },
    });
    return { success: true, source: mdxSource };
  } catch (error: unknown) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export async function getMDXProjectCardDataAction(id: string) {
  if (!isValidGitHubRepo(id)) {
    return null;
  }
  const authorized = await isAuthorized();
  if (!authorized && !isConfiguredProject(id)) {
    return null;
  }
  return await getProjectByRepo(id);
}

export async function getMDXMicroblogPostDataAction(id: number) {
  if (typeof id !== 'number' || !Number.isInteger(id) || id < 1) {
    return null;
  }
  return await getMicroblogPost(id);
}

export async function getMDXBlogPostCardDataAction(id: string, lang: string): Promise<ContentMetadata | null> {
  if (typeof id !== 'string' || typeof lang !== 'string' || id.length > 256 || lang.length > 16) {
    return null;
  }

  const authorized = await isAuthorized();
  const post = await getPost('blog', lang, id);
  if (!post) {
    return null;
  }

  if (post.draft && !authorized && process.env.NODE_ENV !== 'development') {
    return null;
  }

  // Strip full article body and secret preview passcode from card metadata responses
  return {
    ...post,
    content: '',
    preview_passcode: undefined,
  };
}
