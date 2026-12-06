# Several conversations at once

Status: built — several conversations in one project run side by side, and runs outlive the window in the background server ([Architecture](../architecture.md)). Group tabs and split panes are a design preview only (`src/renderer/workspace-preview.tsx`).

The user wants mouse-friendly management of several agents: grouped tabs, a collapsible sidebar, split panes, icons for done, failed and waiting for an answer, and optional sounds. Electron stays; any technology change waits for measurements.

## Screens are not runs

- Session Group: a personal arrangement of conversation references, shown as a Group Tab. It may span projects and is not a Workspace, Task or Run. Switching tabs never starts or cancels a run.
- Pane: a place showing a conversation, document or observation view. Two panes compare implementation and review, four give an overview, one focuses. Closing a pane detaches it; it does not delete a conversation or stop a run.
- Drafts belong to the conversation. Groups, layouts and drafts are personal data (see [navigation and storage](navigation-storage.md)).

## Open choices

- When another conversation runs in the same folder, the user once preferred choices: continue there, use a separate worktree, or start after the current run. The worktree choice is not built; a warning cannot prevent conflicts, and accepting one never relaxes tool approvals.
- Status comes from confirmed results and valid interaction IDs; idle or silence is never success. Clicking a notification navigates, it never answers an approval.

## Performance

Several CLI processes and file conflicts are different problems; another language would not solve two writers on one file. Measure input delay, frame responsiveness, memory, CPU and log throughput with several streams updating, then compare batching, virtualisation, workers or a helper process for the actual bottleneck.

## Sources

- [Herdr agent states](https://herdr.dev/tui/docs/agents/): idle does not mean done.
- [Arc split view](https://start.arc.net/find-focus): revisitable split layouts and a hidden sidebar.
