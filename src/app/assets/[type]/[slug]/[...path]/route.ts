import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import matter from 'gray-matter';
import { Readable } from 'stream';
import { isAuthorized } from '@/auth';

import { getContentRoot } from '@/lib/content-path';

const CONTENT_ROOT = getContentRoot();

function isPrivateNonPreviewDraftDir(dirPath: string): boolean {
  try {
    if (!fs.existsSync(dirPath) || !fs.statSync(dirPath).isDirectory()) return false;
    const mdxFiles = fs.readdirSync(dirPath).filter((f) => f.endsWith('.mdx'));
    if (mdxFiles.length === 0) return false;

    return mdxFiles.every((file) => {
      const raw = fs.readFileSync(path.join(dirPath, file), 'utf8');
      const { data } = matter(raw);
      return data.draft === true && data.preview !== true;
    });
  } catch {
    return false;
  }
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ type: string; slug: string; path: string[] }> }
) {
  const { type, slug, path: pathSegments } = await params;
  const filename = pathSegments.join('/');
  
  if (
    !filename ||
    filename.includes('\0') ||
    slug.includes('\0') ||
    type.includes('\0') ||
    filename.includes('..') ||
    slug.includes('..') ||
    type.includes('..') ||
    filename.endsWith('.mdx')
  ) {
    return new NextResponse('Invalid path', { status: 400 });
  }

  const articleDir = type === 'blog'
    ? path.resolve(CONTENT_ROOT, slug)
    : path.resolve(CONTENT_ROOT, type, slug);

  const filePath = path.resolve(articleDir, filename);

  if (
    !articleDir.startsWith(CONTENT_ROOT + path.sep) ||
    !filePath.startsWith(articleDir + path.sep)
  ) {
    return new NextResponse('Invalid path', { status: 400 });
  }

  if (!fs.existsSync(filePath)) {
    return new NextResponse('Not Found', { status: 404 });
  }

  try {
    const realRoot = fs.realpathSync(CONTENT_ROOT);
    const realFile = fs.realpathSync(filePath);
    if (!realFile.startsWith(realRoot + path.sep)) {
      return new NextResponse('Invalid path', { status: 400 });
    }
  } catch {
    return new NextResponse('Not Found', { status: 404 });
  }

  const stats = fs.statSync(filePath);
  if (!stats.isFile()) {
    return new NextResponse('Not Found', { status: 404 });
  }

  if (process.env.NODE_ENV !== 'development' && isPrivateNonPreviewDraftDir(articleDir)) {
    if (!(await isAuthorized())) {
      return new NextResponse('Not Found', { status: 404 });
    }
  }

  const etag = `W/"${stats.size}-${stats.mtime.getTime()}"`;
  const range = request.headers.get('range');
  const extension = path.extname(filename).toLowerCase();

  const contentTypes: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.glb': 'model/gltf-binary',
    '.gltf': 'model/gltf+json',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mp3': 'audio/mpeg',
    '.ogg': 'audio/ogg',
    '.wav': 'audio/wav',
    '.flac': 'audio/flac',
    '.m4a': 'audio/mp4',
  };

  const contentType = contentTypes[extension] || 'application/octet-stream';
  const securityHeaders: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    ...(extension === '.svg'
      ? {
          'Content-Security-Policy':
            "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'; sandbox allow-same-origin",
        }
      : {}),
  };

  if (range) {
    const parts = range.replace(/bytes=/, "").split("-");
    const start = Number.parseInt(parts[0], 10);
    const end = parts[1] ? Number.parseInt(parts[1], 10) : stats.size - 1;

    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start || start >= stats.size || end >= stats.size) {
      return new NextResponse(null, {
        status: 416,
        headers: {
          'Content-Range': `bytes */${stats.size}`,
        },
      });
    }

    const chunksize = (end - start) + 1;
    const file = fs.createReadStream(filePath, { start, end });
    const stream = Readable.toWeb(file) as ReadableStream;

    return new NextResponse(stream, {
      status: 206,
      headers: {
        ...securityHeaders,
        'Content-Range': `bytes ${start}-${end}/${stats.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunksize.toString(),
        'Content-Type': contentType,
        'ETag': etag,
        'Cache-Control': 'public, max-age=3600, must-revalidate',
      },
    });
  }

  const file = fs.createReadStream(filePath);
  const stream = Readable.toWeb(file) as ReadableStream;

  return new NextResponse(stream, {
    headers: {
      ...securityHeaders,
      'Content-Type': contentType,
      'Content-Length': stats.size.toString(),
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=3600, must-revalidate',
      'ETag': etag,
      'Last-Modified': stats.mtime.toUTCString(),
    },
  });
}
