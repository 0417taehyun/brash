import { createHash, randomUUID } from 'node:crypto';
import { basename, dirname, extname } from 'node:path';
import { realpath } from 'node:fs/promises';
import { contained, readArtifact, readCanonicalFile } from './workspace.js';
import type { ArtifactContent } from '../contracts/desktop.js';

const resourceTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};
export class ArtifactPreviews {
  private readonly entries = new Map<
    string,
    { root: string; name: string; html: string; issues: string[] }
  >();
  async open(
    path: string,
    expected?: ArtifactContent,
    allowedRoot?: string,
  ): Promise<ArtifactContent> {
    const root = await realpath(dirname(path));
    if (allowedRoot && root !== allowedRoot && !contained(allowedRoot, root))
      throw new Error('Preview directory escaped its workspace.');
    const name = basename(path);
    const content = expected ?? (await readArtifact(root, name));
    if (content.kind !== 'html') throw new Error('Choose an HTML document.');
    return this.register(root, name, content);
  }
  private register(root: string, name: string, content: ArtifactContent): ArtifactContent {
    const token = randomUUID();
    this.entries.set(token, { root, name, html: content.content, issues: [] });
    if (this.entries.size > 60) {
      const oldest = this.entries.keys().next().value;
      if (oldest) this.entries.delete(oldest);
    }
    return { ...content, previewUrl: `brash-preview://${token}/${encodeURIComponent(name)}` };
  }
  async reload(address: string): Promise<ArtifactContent> {
    const url = new URL(address);
    const entry = url.protocol === 'brash-preview:' ? this.entries.get(url.host) : undefined;
    if (!entry) throw new Error('Preview expired. Reopen the document.');
    const data = await readCanonicalFile(entry.root, entry.name);
    return this.register(entry.root, entry.name, {
      name: entry.name,
      kind: 'html',
      content: data.toString('utf8'),
      version: createHash('sha256').update(data).digest('hex').slice(0, 16),
    });
  }
  issues(address: string): string[] {
    const url = new URL(address);
    const entry = url.protocol === 'brash-preview:' ? this.entries.get(url.host) : undefined;
    if (!entry) throw new Error('Preview expired. Reopen the document.');
    return [...entry.issues];
  }
  async resource(address: string): Promise<{ data: Buffer; mime: string }> {
    const url = new URL(address);
    const entry = url.protocol === 'brash-preview:' ? this.entries.get(url.host) : undefined;
    if (!entry) throw new Error('Preview expired. Reopen the document.');
    try {
      const path = decodeURIComponent(url.pathname).slice(1);
      if (
        path.split(/[\\/]/).some((part) => !part || part.startsWith('.') || part === 'node_modules')
      )
        throw new Error('Resource outside preview scope.');
      const mime = resourceTypes[extname(path).toLowerCase()];
      if (!mime) throw new Error('Unsupported preview resource.');
      const data =
        path === entry.name ? Buffer.from(entry.html) : await readCanonicalFile(entry.root, path);
      return { data, mime };
    } catch (error) {
      const label = url.pathname.slice(0, 200);
      if (entry.issues.length < 8 && !entry.issues.includes(label)) entry.issues.push(label);
      throw error;
    }
  }
}
