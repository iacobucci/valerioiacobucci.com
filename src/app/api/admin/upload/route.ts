import { NextRequest, NextResponse } from 'next/server';
import { isAuthorized } from '@/auth';
import fs from 'fs';
import path from 'path';
import { pipeline } from 'stream/promises';
import { Readable } from 'stream';
import { ReadableStream as WebReadableStream } from 'stream/web';
import { invalidateTodoCache } from '@/lib/todo-cache';
import { invalidateLinksCache } from '@/lib/links';
import { CONTENT_PATH, resolveAndValidatePath, extractZipSafely } from '@/lib/actions/editor-utils';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  // 1. Authorize admin immediately before reading/streaming any body data
  if (!(await isAuthorized())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!request.body) {
    return NextResponse.json({ error: "No request body provided" }, { status: 400 });
  }

  const { searchParams } = new URL(request.url);
  const dir = searchParams.get('dir') || '';
  const filename = searchParams.get('filename');
  const isZip = searchParams.get('extractZip') === 'true';

  if (!filename) {
    return NextResponse.json({ error: "Missing filename parameter" }, { status: 400 });
  }

  const safeFilename = path.basename(filename);
  if (!safeFilename || safeFilename === '.' || safeFilename === '..' || safeFilename.includes('\0')) {
    return NextResponse.json({ error: "Invalid filename" }, { status: 400 });
  }

  let dirPath: string;
  try {
    dirPath = resolveAndValidatePath(dir);
  } catch {
    return NextResponse.json({ error: "Invalid directory path" }, { status: 400 });
  }

  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }

  const nodeStream = Readable.fromWeb(request.body as unknown as WebReadableStream);

  if (isZip) {
    const tempZipPath = path.join('/tmp', `upload-${Date.now()}-${Math.random().toString(36).slice(2)}.zip`);
    const writeStream = fs.createWriteStream(tempZipPath, { mode: 0o600 });

    try {
      await pipeline(nodeStream, writeStream);
      extractZipSafely(tempZipPath, dirPath);
      return NextResponse.json({ success: true, message: "ZIP extracted successfully" });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Upload stream failed";
      return NextResponse.json({ error: msg }, { status: 400 });
    } finally {
      if (fs.existsSync(tempZipPath)) {
        try {
          fs.unlinkSync(tempZipPath);
        } catch {}
      }
    }
  } else {
    let fullPath: string;
    try {
      fullPath = resolveAndValidatePath(path.relative(CONTENT_PATH, path.join(dirPath, safeFilename)));
    } catch {
      return NextResponse.json({ error: "Invalid file target path" }, { status: 400 });
    }

    const writeStream = fs.createWriteStream(fullPath);

    try {
      await pipeline(nodeStream, writeStream);

      if (safeFilename === 'todo.txt') {
        invalidateTodoCache();
      } else if (safeFilename === 'links.json') {
        invalidateLinksCache();
      }

      return NextResponse.json({ success: true, filename: safeFilename });
    } catch (err: unknown) {
      if (fs.existsSync(fullPath)) {
        try {
          fs.unlinkSync(fullPath);
        } catch {}
      }
      const msg = err instanceof Error ? err.message : "File write stream failed";
      return NextResponse.json({ error: msg }, { status: 500 });
    }
  }
}
