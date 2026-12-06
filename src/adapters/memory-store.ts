import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { parseMemoryFile, parseMemoryList } from '../contracts/memory.js';
import type { MemoryEntry } from '../contracts/memory.js';
import type { MemoryStorePort } from '../application/memory-service.js';
const maximumBytes = 8 * 1024 * 1024;
export class MemoryStore implements MemoryStorePort {
  constructor(private readonly directory: string) {}
  load(): MemoryEntry[] {
    let fd: number;
    try {
      fd = openSync(join(this.directory, 'memory.json'), constants.O_RDONLY | constants.O_NOFOLLOW);
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
      throw error;
    }
    try {
      const stats = fstatSync(fd);
      if (!stats.isFile() || stats.size > maximumBytes)
        throw new Error('Invalid or oversized memory file; original preserved.');
      const value: unknown = JSON.parse(readFileSync(fd, 'utf8'));
      return parseMemoryFile(value);
    } finally {
      closeSync(fd);
    }
  }
  save(entries: MemoryEntry[]): void {
    const payload = JSON.stringify({ version: 1, entries: parseMemoryList(entries) });
    if (Buffer.byteLength(payload) > maximumBytes)
      throw new Error('Memory file exceeds size limit.');
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    const temporary = join(this.directory, `memory-${randomUUID()}.tmp`);
    const fd = openSync(temporary, 'wx', 0o600);
    try {
      writeFileSync(fd, payload);
      fsyncSync(fd);
    } catch (error) {
      closeSync(fd);
      unlinkSync(temporary);
      throw error;
    }
    closeSync(fd);
    try {
      renameSync(temporary, join(this.directory, 'memory.json'));
    } catch (error) {
      unlinkSync(temporary);
      throw error;
    }
  }
}
