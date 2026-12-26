import { isAuthorized } from "@/auth";
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';

import { getContentRoot } from "../content-path";

export const CONTENT_PATH = getContentRoot();

function getRealContentRoot(): string {
  return fs.existsSync(CONTENT_PATH) ? fs.realpathSync(CONTENT_PATH) : CONTENT_PATH;
}

export function resolveAndValidatePath(relativePath: string): string {
  if (typeof relativePath !== 'string' || relativePath.includes('\0')) {
    throw new Error("Invalid path");
  }

  const fullPath = path.resolve(CONTENT_PATH, relativePath);
  if (fullPath !== CONTENT_PATH && !fullPath.startsWith(CONTENT_PATH + path.sep)) {
    throw new Error("Invalid path: Out of bounds");
  }

  const realRoot = getRealContentRoot();

  // Walk up to nearest existing ancestor and verify realpath does not escape CONTENT_PATH via symlink
  let probe = fullPath;
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }

  if (fs.existsSync(probe)) {
    const lstat = fs.lstatSync(probe);
    if (probe === fullPath && lstat.isSymbolicLink()) {
      throw new Error("Invalid path: Symbolic links are not allowed");
    }
    const realProbe = fs.realpathSync(probe);
    if (realProbe !== realRoot && !realProbe.startsWith(realRoot + path.sep)) {
      throw new Error("Invalid path: Escapes content root");
    }
  }

  return fullPath;
}

const SAFE_UNZIP_PYTHON = `
import os, stat, sys, zipfile

zip_path = sys.argv[1]
dest_dir = os.path.realpath(sys.argv[2])
MAX_FILES = 2000
MAX_TOTAL_SIZE = 512 * 1024 * 1024

with zipfile.ZipFile(zip_path, 'r') as zf:
    infos = zf.infolist()
    if len(infos) > MAX_FILES:
        raise ValueError(f"Archive contains too many entries ({len(infos)} > {MAX_FILES})")
    total_size = 0
    for info in infos:
        name = info.filename
        if '\\x00' in name:
            raise ValueError("Null byte in archive entry")
        unix_mode = (info.external_attr >> 16) & 0o170000
        if unix_mode == stat.S_IFLNK:
            raise ValueError(f"Symbolic link entry rejected: {name}")
        if unix_mode not in (0, stat.S_IFREG, stat.S_IFDIR):
            raise ValueError(f"Unsupported special file entry rejected: {name}")
        total_size += max(0, info.file_size)
        if total_size > MAX_TOTAL_SIZE:
            raise ValueError("Archive uncompressed size exceeds safety limit")

        target = os.path.realpath(os.path.join(dest_dir, name))
        if target != dest_dir and not target.startswith(dest_dir + os.sep):
            raise ValueError(f"Zip-Slip path traversal rejected: {name}")

    for info in infos:
        target = os.path.realpath(os.path.join(dest_dir, info.filename))
        if info.is_dir() or info.filename.endswith('/'):
            os.makedirs(target, exist_ok=True)
        else:
            os.makedirs(os.path.dirname(target), exist_ok=True)
            with zf.open(info, 'r') as src, open(target, 'wb') as dst:
                while True:
                    chunk = src.read(65536)
                    if not chunk:
                        break
                    dst.write(chunk)
`;

export function extractZipSafely(zipPath: string, destDir: string): void {
  const validatedDest = resolveAndValidatePath(path.relative(CONTENT_PATH, destDir));
  fs.mkdirSync(validatedDest, { recursive: true });

  const res = spawnSync('python3', ['-c', SAFE_UNZIP_PYTHON, zipPath, validatedDest], {
    encoding: 'utf8',
    timeout: 60000,
  });

  if (res.status !== 0) {
    const errMsg = res.stderr?.trim() || res.stdout?.trim() || 'Safe ZIP extraction failed';
    throw new Error(errMsg);
  }
}

export async function checkAuth() {
  if (!(await isAuthorized())) {
    throw new Error("Unauthorized");
  }
}
