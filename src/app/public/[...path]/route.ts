import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';

import { resolveContentPath } from '@/lib/content-path';

const PUBLIC_ROOT = resolveContentPath('public');

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  const { path: pathSegments } = await params;
  const filename = pathSegments.join('/');
  
  if (!filename || filename.includes('\0') || filename.includes('..')) {
    return new NextResponse('Invalid path', { status: 400 });
  }

  const filePath = path.resolve(PUBLIC_ROOT, filename);
  if (!filePath.startsWith(PUBLIC_ROOT + path.sep)) {
    return new NextResponse('Invalid path', { status: 400 });
  }

  if (!fs.existsSync(filePath)) {
    return new NextResponse('Not Found', { status: 404 });
  }

  try {
    const realRoot = fs.realpathSync(PUBLIC_ROOT);
    const realTarget = fs.realpathSync(filePath);
    if (realTarget !== realRoot && !realTarget.startsWith(realRoot + path.sep)) {
      return new NextResponse('Invalid path', { status: 400 });
    }
  } catch {
    return new NextResponse('Not Found', { status: 404 });
  }

  const stats = fs.statSync(filePath);
  let targetPath = filePath;
  let relSegments = pathSegments;

  // If it's a directory, serve its index.html directly (no /index.html in the URL)
  if (stats.isDirectory()) {
    const indexPath = path.join(filePath, 'index.html');
    if (!fs.existsSync(indexPath)) {
      return new NextResponse('Directory listing not allowed', { status: 403 });
    }
    targetPath = indexPath;
    relSegments = [...pathSegments, 'index.html'];
  }

  const targetStats = targetPath === filePath ? stats : fs.statSync(targetPath);
  const etag = `W/"${targetStats.size}-${targetStats.mtime.getTime()}"`;
  const extension = path.extname(targetPath).toLowerCase();

  const contentTypes: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.wasm': 'application/wasm',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',
    '.mid': 'audio/midi',
    '.midi': 'audio/midi',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.glb': 'model/gltf-binary',
    '.gltf': 'model/gltf+json',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.pdf': 'application/pdf',
    '.txt': 'text/plain; charset=utf-8',
  };

  const contentType = contentTypes[extension] || 'application/octet-stream';

  // For clean URLs like /public/cantata (no trailing slash, no /index.html),
  // inject <base href="/public/cantata/"> so relative ./assets resolve inside the app folder.
  if (
    extension === '.html' &&
    path.basename(targetPath).toLowerCase() === 'index.html' &&
    relSegments.length >= 2
  ) {
    let html = fs.readFileSync(targetPath, 'utf-8');
    if (!/<base\b/i.test(html)) {
      const dirHref = `/public/${relSegments.slice(0, -1).map(encodeURIComponent).join('/')}/`;
      html = html.replace(/<head(\s[^>]*)?>/i, (m) => `${m}\n    <base href="${dirHref}" />`);
    }
    return new NextResponse(html, {
      headers: {
        'Content-Type': contentType,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        'ETag': etag,
        'Last-Modified': targetStats.mtime.toUTCString(),
      },
    });
  }

  const file = fs.createReadStream(targetPath);
  const stream = Readable.toWeb(file) as ReadableStream;

  return new NextResponse(stream, {
    headers: {
      'Content-Type': contentType,
      'Content-Length': targetStats.size.toString(),
      'Accept-Ranges': 'bytes',
      'X-Content-Type-Options': 'nosniff',
      ...(extension === '.svg'
        ? { 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox" }
        : {}),
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'ETag': etag,
      'Last-Modified': targetStats.mtime.toUTCString(),
    },
  });
}
