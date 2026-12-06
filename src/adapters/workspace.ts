import { constants } from 'node:fs';
import { open, readdir, realpath, lstat, mkdir, mkdtemp } from 'node:fs/promises';
import { dirname, resolve, relative, isAbsolute, join, basename, extname, sep } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { Artifact, ArtifactContent, Attachment } from '../contracts/desktop.js';
const darwinOpenNoFollowAnyPathComponent = 0x20000000;
const noSymlinks =
  process.platform === 'darwin' ? darwinOpenNoFollowAnyPathComponent : constants.O_NOFOLLOW;
const limit = 5 * 1024 * 1024;
const mimeTypes: Record<string, string> = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
};
const textTypes = new Set(['.md', '.txt', '.json', '.css', '.js', '.ts', '.tsx', '.jsx', '.csv']);
export function contained(root: string, candidate: string): boolean {
  const relativePath = relative(root, candidate);
  return (
    relativePath !== '' &&
    !relativePath.startsWith(`..${sep}`) &&
    relativePath !== '..' &&
    !isAbsolute(relativePath)
  );
}
async function safePath(root: string, name: string): Promise<string> {
  const base = await realpath(root);
  const path = resolve(base, name);
  if (!contained(base, path)) throw new Error('프로젝트 밖의 파일은 열 수 없습니다.');
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error('일반 파일만 열 수 있습니다.');
  if (!contained(base, await realpath(path))) throw new Error('외부 링크는 열 수 없습니다.');
  return path;
}
export async function safeRead(root: string, name: string, maximumBytes = limit): Promise<Buffer> {
  const path = await safePath(root, name);
  return readCanonicalFile(dirname(path), basename(path), maximumBytes);
}
export async function readCanonicalFile(
  root: string,
  name: string,
  maximumBytes = limit,
): Promise<Buffer> {
  const path = resolve(root, name);
  if (!contained(root, path)) throw new Error('Resource outside preview scope.');
  const handle = await open(path, constants.O_RDONLY | noSymlinks);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > maximumBytes)
      throw new Error(`미리보기는 ${maximumBytes / 1024 / 1024} MB 이하 파일만 지원합니다.`);
    const data = await handle.readFile();
    if (data.length > maximumBytes) throw new Error('Preview resource exceeds the size limit.');
    return data;
  } finally {
    await handle.close();
  }
}
export async function readCanonicalRange(
  root: string,
  name: string,
  from: number,
  length: number,
): Promise<{ size: number; start: number; bytes: Buffer }> {
  const path = resolve(root, name);
  if (!contained(root, path)) throw new Error('Resource outside preview scope.');
  const handle = await open(path, constants.O_RDONLY | noSymlinks);
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new Error('일반 파일만 읽을 수 있습니다.');
    const start = from < 0 ? Math.max(0, info.size + from) : Math.min(from, info.size);
    const bytes = Buffer.alloc(Math.min(length, info.size - start));
    let read = 0;
    while (read < bytes.length) {
      const { bytesRead } = await handle.read(bytes, read, bytes.length - read, start + read);
      if (!bytesRead) break;
      read += bytesRead;
    }
    return { size: info.size, start, bytes: bytes.subarray(0, read) };
  } finally {
    await handle.close();
  }
}
function kindFor(name: string): Artifact['kind'] | null {
  const extension = extname(name).toLowerCase();
  if (extension === '.html' || extension === '.htm') return 'html';
  if (textTypes.has(extension)) return 'text';
  if (mimeTypes[extension]?.startsWith('image/')) return 'image';
  if (extension === '.pdf') return 'pdf';
  return null;
}
export async function readArtifact(root: string, name: string): Promise<ArtifactContent> {
  const kind = kindFor(name);
  if (!kind) throw new Error('지원하지 않는 미리보기 형식입니다.');
  const data = await safeRead(root, name);
  return {
    kind,
    name: basename(name),
    version: createHash('sha256').update(data).digest('hex').slice(0, 16),
    content:
      kind === 'image'
        ? `data:${mimeTypes[extname(name).toLowerCase()]};base64,${data.toString('base64')}`
        : kind === 'pdf'
          ? ''
          : data.toString('utf8'),
  };
}
export async function collectArtifacts(root: string): Promise<Artifact[]> {
  const found: Artifact[] = [];
  let total = 0;
  async function walk(directory: string, depth: number) {
    if (depth > 3 || found.length >= 100) return;
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (
        entry.name.startsWith('.') ||
        ['node_modules', 'dist', 'attachments'].includes(entry.name)
      )
        continue;
      const full = join(directory, entry.name);
      if (entry.isDirectory()) await walk(full, depth + 1);
      else if (entry.isFile() && kindFor(entry.name)) {
        const stat = await lstat(full);
        if (stat.size > limit || total + stat.size > 20 * limit) continue;
        const path = relative(root, full);
        const content = await readArtifact(root, path);
        total += stat.size;
        found.push({
          path,
          name: path,
          kind: content.kind,
          version: content.version,
          size: stat.size,
        });
        if (found.length >= 100) break;
      }
    }
  }
  await walk(root, 0);
  return found.sort((left, right) =>
    left.kind === 'html' && right.kind !== 'html' ? -1 : left.path.localeCompare(right.path),
  );
}
export async function importAttachment(root: string, source: string): Promise<Attachment> {
  const sourcePath = join(await realpath(dirname(source)), basename(source));
  const base = await realpath(root);
  const directory = join(base, 'attachments');
  await mkdir(directory, { recursive: true });
  if ((await realpath(directory)) !== directory) throw new Error('첨부 폴더가 외부 링크입니다.');
  const id = randomUUID();
  const extension = extname(source).toLowerCase();
  const path = join(directory, `${id}${extension.replace(/[^.a-z0-9]/g, '')}`);
  const input = await open(sourcePath, constants.O_RDONLY | noSymlinks);
  let size: number;
  try {
    const info = await input.stat();
    const fileLimit = mimeTypes[extension]?.startsWith('image/')
      ? 20 * 1024 * 1024
      : 50 * 1024 * 1024;
    if (!info.isFile() || info.size > fileLimit)
      throw new Error('이미지는 20 MB, 그 외 일반 파일은 50 MB 이하여야 합니다.');
    const data = await input.readFile();
    if (data.length > fileLimit) throw new Error('첨부 파일 크기 제한을 초과했습니다.');
    size = data.length;
    const output = await open(
      path,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | noSymlinks,
      0o600,
    );
    try {
      await output.writeFile(data);
    } finally {
      await output.close();
    }
  } finally {
    await input.close();
  }
  const mime = mimeTypes[extension] ?? 'application/octet-stream';
  return {
    id,
    name: basename(source),
    path,
    mime,
    size,
    kind: mime.startsWith('image/')
      ? 'image'
      : mime.startsWith('video/')
        ? 'video'
        : extension === '.pdf'
          ? 'document'
          : 'file',
  };
}
export async function reviewSnapshot(
  root: string,
  storage: string,
  attachments: Attachment[] = [],
): Promise<{ path: string; version: string }> {
  await mkdir(storage, { recursive: true });
  const target = await realpath(await mkdtemp(join(storage, 'review-')));
  const files = await collectArtifacts(root);
  if (!files.length) throw new Error('리뷰할 산출물이 없습니다.');
  const hash = createHash('sha256');
  for (const file of files) {
    const data = await safeRead(root, file.path);
    hash.update(file.path).update(data);
    const destination = join(target, file.path);
    await mkdir(resolve(destination, '..'), { recursive: true });
    const handle = await open(destination, 'wx', 0o444);
    try {
      await handle.writeFile(data);
    } finally {
      await handle.close();
    }
  }
  const base = await realpath(root);
  for (const attachment of attachments) {
    const data = await safeRead(base, relative(base, attachment.path), 50 * 1024 * 1024);
    const name = join('attachments', basename(attachment.path));
    const destination = join(target, name);
    await mkdir(dirname(destination), { recursive: true });
    const handle = await open(
      destination,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | noSymlinks,
      0o444,
    );
    try {
      await handle.writeFile(data);
    } finally {
      await handle.close();
    }
    hash.update(name).update(data);
  }
  return { path: target, version: hash.digest('hex').slice(0, 16) };
}
