# Navigation and personal storage

Status: proposal, not chosen or built. The project-focused sidebar is built (project switcher, conversation search, agent filter, date groups, display language). What it stores today is listed in [Data and privacy](../architecture.md#data-and-privacy).

## Problem

Users want to rename projects, date groups and conversations, pin and link conversations, and keep their browsing state. That data needs a home that does not touch the project folder or the CLIs' own history.

## Recommendation

Keep personal navigation data in the app's own store (`<userData>/local/`), not in each project. The app works with no `.brash/` folder, a read-only project can still be organised, and conversation titles and native IDs never land in a repository. Only settings or written knowledge meant to travel with a project go into the project, preferring the existing `docs/`, `GLOSSARY.md` and `AGENTS.md`. A file's presence never makes an agent read or run it, and a project file cannot change host permissions or skip approvals.

## Project registry

Start small: immutable app project ID, verified canonical path, display name, path status, and app or native conversation references. `(provider, nativeSessionId)` identifies a native conversation.

- The display name is separate from the folder name; renaming never changes the folder, the CLI's title or the ID.
- A moved folder shows "path missing" and the user reconnects it. Never merge by repo URL, folder name or inode alone; worktrees and subfolders stay distinct.
- Linking a new path in the UI does not change the Provider's original working folder; resume support is checked separately.

## Aliases, dates and language

- Navigation Alias: a user-chosen name for a project, date group or conversation. It never changes the folder, date basis or original conversation ID, and dates stay next to the alias so sorting holds.
- Date basis: group by the original creation time in a fixed time zone. Both CLIs report a creation time, but the history contract only keeps the latest update (`updatedAt`), so it must be extended. Regrouping by latest activity moves a conversation every time it continues.
- Language: `t(ko, en)` and `'ko' | 'en'` cover two languages. More languages need message keys, per-language catalogs, a registry of supported languages, `system` kept apart from the resolved language, fallbacks, and checked plural, date and number formats. Only languages that are actually translated can be chosen.

## Loading cost

At start the app reads all of `sessions.json`, then 50 native conversations per Provider per page and 100 messages per page of a conversation. Search covers the titles and paths already loaded, not full text. Rediscovering a saved binding can walk up to 100 list pages. Show recent metadata first with its freshness, refresh only the project or conversation in use, and measure start, switch, open, resume and artifact collection separately before adding a cache, a full-text index or a database. A cache is rebuildable and separate from user aliases.

## Open questions

- Export and import, since a global store does not follow the user to another machine.
- If the registry is split into several files: recovery when one write fails, and two app windows writing at once.
- Show "saved" only after a successful write; titles and IDs may be private, so personal data never merges into shared files automatically, and `.gitignore` is never edited.
