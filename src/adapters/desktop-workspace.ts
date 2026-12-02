import { realpath, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { DesktopWorkspace } from '../application/desktop-ports.js';
import { collectArtifacts, importAttachment, readArtifact, reviewSnapshot } from './workspace.js';

export function createDesktopWorkspace(storagePath: string): DesktopWorkspace {
  return {
    async create(_id, folder) {
      const path = await realpath(folder);
      return { path, title: basename(path) };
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
