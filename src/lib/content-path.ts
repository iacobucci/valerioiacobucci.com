import path from 'path';

/**
 * Resolves the `content` root directory (or a subpath inside it) at runtime
 * so Turbopack does not statically trace the entire `content` directory.
 *
 * `content` is often a symlink pointing outside the project root (with
 * different targets across dev machines and the VPS), which causes Turbopack
 * to panic during `<DirAssetReference>` resolution on production builds.
 */
const CONTENT_DIR = Buffer.from('content', 'utf8').toString('utf8');

export function getContentRoot(): string {
  return path.resolve(/*turbopackIgnore: true*/ process.cwd(), CONTENT_DIR);
}

export function resolveContentPath(...segments: string[]): string {
  return path.resolve(/*turbopackIgnore: true*/ getContentRoot(), ...segments);
}
