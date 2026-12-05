import type { Provider, Session } from '../contracts/desktop.js';
import type { HistorySession } from '../contracts/history.js';

/** A new conversation whose first message has not been sent: no CLI session exists yet. */
export const isUnsent = (session: Session) =>
  !session.runs.length && !session.nativeSession && !session.handoff;
export type NavigationEntry = {
  id: string;
  projectPath: string | null;
  title: string;
  provider: Provider;
  at: string;
  appSessionId: string | null;
  history: HistorySession | null;
};
export function navigationEntries(
  appSessions: Session[],
  history: HistorySession[],
): NavigationEntry[] {
  const entries = new Map<string, NavigationEntry>();
  for (const item of history) {
    const id = `native:${item.provider}:${item.id}`;
    entries.set(id, {
      id,
      projectPath: item.projectPath,
      title: item.title,
      provider: item.provider,
      at: item.updatedAt,
      appSessionId: null,
      history: item,
    });
  }
  for (const session of appSessions) {
    const id = session.nativeSession
      ? `native:${session.provider}:${session.nativeSession.id}`
      : `app:${session.id}`;
    const original = entries.get(id);
    const activity = session.runs.reduce((latest, run) => {
      const time = run.endedAt ?? run.startedAt;
      return Date.parse(time) > Date.parse(latest) ? time : latest;
    }, original?.at ?? session.createdAt);
    entries.set(id, {
      id,
      projectPath: session.workspacePath,
      title: session.title,
      provider: session.provider,
      at: activity,
      appSessionId: session.id,
      history: original?.history ?? null,
    });
  }
  return [...entries.values()].toSorted(
    (a, b) => Date.parse(b.at) - Date.parse(a.at) || a.id.localeCompare(b.id),
  );
}
export function filterNavigation(
  entries: NavigationEntry[],
  projectPath: string | null,
  query: string,
  provider: Provider | 'all',
): NavigationEntry[] {
  const text = query.trim().normalize('NFKC').toLocaleLowerCase();
  return entries.filter(
    (entry) =>
      entry.projectPath === projectPath &&
      (provider === 'all' || entry.provider === provider) &&
      `${entry.title} ${entry.history?.title ?? ''}`
        .normalize('NFKC')
        .toLocaleLowerCase()
        .includes(text),
  );
}
export function navigationDay(at: string): string {
  const date = new Date(at);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
