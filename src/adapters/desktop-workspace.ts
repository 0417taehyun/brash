import { mkdir, realpath, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { DesktopWorkspace } from '../application/desktop-ports.js';
import { collectArtifacts, importAttachment, readArtifact, reviewSnapshot } from './workspace.js';

export function createDesktopWorkspace(storagePath: string): DesktopWorkspace {
  return {
    async create(id, folder) {
      const path = folder ? await realpath(folder) : join(storagePath, 'workspaces', id);
      await mkdir(path, { recursive: true });
      return { path: await realpath(path), title: folder ? basename(path) : '새 데모 프로젝트' };
    },
    collectArtifacts,
    importAttachment,
    readArtifact,
    async reviewSnapshot(workspace, attachments) {
      const snapshot = await reviewSnapshot(workspace, join(storagePath, 'snapshots'), attachments);
      return {
        ...snapshot,
        attachments: attachments.map((file) => ({
          ...file,
          path: join(snapshot.path, 'attachments', basename(file.path)),
        })),
      };
    },
    removeSnapshot: (path) => rm(path, { recursive: true, force: true }),
  };
}
