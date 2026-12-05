# Several conversations at once

Status: design preview only (`src/renderer/workspace-preview.tsx`). The app has no group tabs, split panes or runs that outlive the window.

The user wants mouse-friendly management of several agents: grouped tabs, a collapsible sidebar, split panes, icons for done, failed and waiting for an answer, and optional sounds. Electron stays; any technology change waits for measurements.

## Screens are not runs

- Session Group: a personal arrangement of conversation references, shown as a Group Tab. It may span projects and is not a Workspace, Task or Run. Switching tabs never starts or cancels a run.
- Pane: a place showing a conversation, document or observation view. Two panes compare implementation and review, four give an overview, one focuses. Closing a pane detaches it; it does not delete a conversation or stop a run.
- Drafts belong to the conversation. Groups, layouts and drafts are personal data (see [navigation and storage](navigation-storage.md)).

## Running in the same project

The CLIs can run several conversations in one project, and so does Brash (2026-12-05): only one conversation, or two bound to one CLI session, is kept to one turn at a time. The composer says when another conversation is running in the same folder. Earlier the user preferred a warning with choices: continue in the same folder, use a separate worktree, or start after the current run; the worktree choice is not built. A warning cannot prevent conflicts, since the files a run will touch are unknown in advance. Creating a worktree is an explicit file operation, and accepting a warning never relaxes tool approvals.

## Runs that outlive the window

The user wants work to continue after the window closes. Today closing quits and cancels runs. Closing a view, stopping a run and quitting the app need separate meanings, and renderer reloads, window close, force quit and sleep or restart are different guarantees.

Status comes from confirmed results and valid interaction IDs. Idle or silence is never success (Unseen Completion: finished but not yet seen by the user). Run state and unread notifications are separate; clicking a notification navigates, it never answers an approval. Real notifications need dedupe, permission, do-not-disturb, batching and expired requests.

## Performance

Several CLI processes and file conflicts are different problems; another language would not solve two writers on one file. Measure input delay, frame responsiveness, memory, CPU and log throughput with several streams updating, then compare batching, virtualisation, workers or a helper process for the actual bottleneck.

## Sources

- [Herdr agent states](https://herdr.dev/tui/docs/agents/): idle does not mean done.
- [Arc split view](https://start.arc.net/find-focus): revisitable split layouts and a hidden sidebar.
