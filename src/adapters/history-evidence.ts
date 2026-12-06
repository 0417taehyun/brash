import { randomUUID } from 'node:crypto';
import { open, realpath, stat } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, normalize, resolve, sep } from 'node:path';
import { homedir } from 'node:os';
import type { HistoryReader } from '../application/desktop-ports.js';
import type { Session } from '../contracts/desktop.js';
import type { HistoryProvider } from '../contracts/history.js';
import type {
  HistoryDocument,
  HistoryDocumentReference,
  HistoryEvidence,
  HistoryEvidencePage,
} from '../contracts/history-evidence.js';
import { htmlReferences, mergeHistoryEvents } from './history-extraction.js';
// visualize-style sources live in <dir>/src/<name>.html and build to <dir>/<name>.html.
async function preferBuilt(path: string): Promise<{ path: string; isUnbuiltSource: boolean }> {
  if (basename(dirname(path)) !== 'src') return { path, isUnbuiltSource: false };
  // stat before open: opening a FIFO or device would block a file-system worker thread forever.
  const own = await stat(path).catch(() => null);
  if (!own?.isFile()) return { path, isUnbuiltSource: false }; // status check below reports it
  let head: string;
  try {
    const file = await open(path, 'r');
    try {
      const { buffer, bytesRead } = await file.read(Buffer.alloc(4096), 0, 4096, 0);
      head = buffer.subarray(0, bytesRead).toString('utf8');
    } finally {
      await file.close();
    }
  } catch {
    return { path, isUnbuiltSource: false }; // unreadable: keep the referenced path; opening it reports the error
  }
  if (/<html[\s>]|<!doctype/i.test(head)) return { path, isUnbuiltSource: false };
  const built = join(dirname(dirname(path)), basename(path));
  const info = await stat(built).catch(() => null); // no build output: keep the fragment
  return info?.isFile() ? { path: built, isUnbuiltSource: false } : { path, isUnbuiltSource: true };
}
export function createHistoryEvidenceService(reader: HistoryReader) {
  const registered = new Map<string, { path: string; root: string }>();
  const ids = new Map<string, string>();
  const collect = async (
    key: string,
    workspace: string | null,
    page: HistoryEvidencePage,
  ): Promise<HistoryEvidence> => {
    const refs = new Map<
      string,
      HistoryDocumentReference & { isUnbuiltSource: boolean; relative: string | null }
    >();
    for (const ref of page.documents) {
      if (ref.path.includes('\0') || !['.html', '.htm'].includes(extname(ref.path).toLowerCase()))
        continue;
      const expanded = ref.path.startsWith('~/') ? join(homedir(), ref.path.slice(2)) : ref.path;
      if (!isAbsolute(expanded) && !workspace) continue;
      const target = await preferBuilt(resolve(workspace ?? '/', expanded));
      if (!refs.has(target.path))
        refs.set(target.path, {
          ...ref,
          ...target,
          relative: isAbsolute(expanded) ? null : normalize(expanded),
        });
    }
    const documents: (HistoryDocument & { relative: string | null })[] = [];
    for (const { relative, ...ref } of [...refs.values()].slice(0, 256)) {
      const cacheKey = `${key}:${ref.path}`;
      const id = ids.get(cacheKey) ?? randomUUID();
      ids.set(cacheKey, id);
      let status: HistoryDocument['status'] = 'available';
      try {
        const path = await realpath(ref.path);
        const info = await stat(path);
        if (!info.isFile() || info.size > 5 * 1024 * 1024) status = 'unreadable';
        else registered.set(id, { path, root: dirname(path) });
      } catch (error) {
        status =
          typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
            ? 'missing'
            : 'unreadable';
      }
      if (status !== 'available') registered.delete(id);
      documents.push({ ...ref, id, name: basename(ref.path), status, relative });
    }
    while (ids.size > 2048) {
      const oldest = ids.keys().next().value;
      if (oldest) {
        const id = ids.get(oldest);
        if (id) registered.delete(id);
        ids.delete(oldest);
      }
    }
    // A relative reference that resolves to nothing, while an openable document's path ends with
    // that same relative path, was resolved from the wrong working folder: hide the duplicate.
    const openable = documents.filter((item) => item.status === 'available');
    const misresolved = ({ relative, status }: (typeof documents)[number]) =>
      relative !== null &&
      status === 'missing' &&
      openable.some((item) => item.path.endsWith(`${sep}${relative}`));
    const notices = [
      ...new Set([...page.notices, ...(refs.size > 256 ? ['history-document-limit'] : [])]),
    ];
    const listed: HistoryDocument[] = documents
      .filter((item) => !misresolved(item))
      .map(({ id, path, sourceMessageId, name, status, isUnbuiltSource }) => ({
        id,
        path,
        sourceMessageId,
        name,
        status,
        isUnbuiltSource,
      }));
    const counts = new Map<string, number>();
    for (const item of listed) counts.set(item.name, (counts.get(item.name) ?? 0) + 1);
    const short = (item: HistoryDocument) => `${basename(dirname(item.path))}/${item.name}`;
    const shortCounts = new Map<string, number>();
    for (const item of listed)
      if ((counts.get(item.name) ?? 0) > 1)
        shortCounts.set(short(item), (shortCounts.get(short(item)) ?? 0) + 1);
    for (const item of listed)
      if ((counts.get(item.name) ?? 0) > 1)
        item.name = (shortCounts.get(short(item)) ?? 0) > 1 ? item.path : short(item);
    listed.sort((a, b) => Number(b.status === 'available') - Number(a.status === 'available'));
    return {
      documents: listed,
      events: mergeHistoryEvents(page.events),
      notices,
      complete: !notices.some((notice) => /limit|unavailable/.test(notice)),
      ...(page.usage ? { usage: page.usage } : {}),
      ...(page.unseen ? { unseen: page.unseen } : {}),
    };
  };
  const inspect = async (provider: HistoryProvider, id: string): Promise<HistoryEvidence> => {
    const first = await reader.read(provider, id, null);
    const page = reader.evidence
      ? await reader.evidence(provider, id)
      : {
          documents: first.messages.flatMap((message) => htmlReferences(message.text, message.id)),
          events: [],
          notices: ['native-evidence-unavailable'],
        };
    return collect(`${provider}:${id}`, first.session.projectPath, page);
  };
  return {
    inspect,
    inspectApp: async (session: Session): Promise<HistoryEvidence> => {
      const native = session.nativeSession
        ? await inspect(session.provider, session.nativeSession.id)
        : null;
      const references = [
        ...session.messages.flatMap((message) => htmlReferences(message.text, message.id)),
        ...session.runs.flatMap((run) => htmlReferences(run.text, run.id)),
      ];
      const page: HistoryEvidencePage = {
        documents: [...(native?.documents ?? []), ...references],
        events: native?.events ?? [],
        notices: native?.notices ?? [],
        ...(native?.usage ? { usage: native.usage } : {}),
        ...(native?.unseen ? { unseen: native.unseen } : {}),
      };
      return collect(`app:${session.id}`, session.workspacePath, page);
    },
    document: (id: string): { path: string; root: string } => {
      const document = registered.get(id);
      if (!document)
        throw new Error('Document is not registered by an inspected session. Refresh the Viewer.');
      return { ...document };
    },
  };
}
