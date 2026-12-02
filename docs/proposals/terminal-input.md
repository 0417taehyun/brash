# Terminal inside a conversation

Status: proposal; no PTY, terminal dependency or code exists.

## Problem

The user wants to type ordinary CLI commands (`cd`, `ls`) next to a conversation. Guessing from the text whether `ls` is for the agent or the local shell is not acceptable.

## Options

| Option                                        | Gives                                                                | Cost                                                                                                  |
| --------------------------------------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Limited command runner                        | Fixed program and arguments, output shown                            | Not a terminal: no aliases, exports, pipes or interactive tools; an app-level `cd` is not the shell's |
| **Explicit terminal mode with a lasting PTY** | `cd`, `ls`, shell environment and history, Ctrl-C, interactive tools | PTY lifetime, size, I/O, permissions, buffering, and packaging a native module for Electron           |
| Open an external terminal                     | The user's own Terminal or iTerm                                     | Weak link to the conversation: no output selection, context attachment or observation                 |

Recommendation: an explicit **Chat / Terminal** switch per conversation, with the terminal as its own resource. Each mode keeps its own draft, and switching never runs anything. One `exec` per command cannot act as a terminal: each child process ends, and `process.chdir` in main would affect every conversation. [xterm.js](https://xtermjs.org/docs/) renders; [node-pty](https://github.com/microsoft/node-pty) runs the shell.

## Working folder

- `AppSession → TerminalSession(terminalId, initialWorkspace, lifecycle)`, one per conversation at first. Split panes do not duplicate the shell.
- The terminal's folder and the agent's workspace are separate. `cd ../other` never moves the agent, its native conversation or its model and skill catalogs.
- Show the shell's folder only from verified shell integration; never parse the prompt or assume `cd` worked. Remote `ssh` or `tmux` paths are not local projects.
- Closing the panel, ending the PTY and quitting the app are different. No promise of shell continuity across restarts.
- The terminal does not lift the one-run-per-project lock (see [Limitations](../architecture.md#limitations)). A human editing files in the shell can still collide with the agent.

## Permissions and IPC

Commands the user types are the user's commands and do not go through the agent's approval queue. Agent output, A2UI and artifact HTML never gain terminal input, and the terminal never becomes a way around tool approvals.

The architecture forbids a generic command bridge ([Desktop runtime](../architecture.md#desktop-runtime)), so this changes the contract, docs and checks together. Not an `execute(command, cwd, env)` IPC: host-issued `terminalId` with open, input, resize, close and subscribe, size limits and owner checks. Main owns the PTY; preload exposes no raw IPC or shell. The host sets the shell, folder and environment as arguments, never by building strings like `cd "${path}"; ${command}`. [Electron security](https://www.electronjs.org/docs/latest/tutorial/security)

## Output and observation

Output is an untrusted byte stream: never HTML, and links or control sequences cannot read files, call IPC, open protocols or touch the clipboard ([xterm.js security](https://xtermjs.org/docs/guides/security/)). Keystrokes and passwords are not logged or sent to a model by default. Fast output needs backpressure and bounded scrollback, with truncation shown.

The user can attach selected output or a file to the conversation through the existing validation. Observation marks `actor=user, origin=terminal`; PTY start and end, input and output can be recorded, but Enter is not proof a command started or succeeded. Exact command start, end, exit and folder need shell integration, otherwise they are unavailable.

## First scope

macOS, one explicit terminal mode, one lasting shell per conversation, `cd` then `pwd`/`ls` keeps state, Ctrl-C, resize and exit, separate drafts, and attaching selected output. Check Korean IME, paste and multi-line input, shell failure and exit, output floods, input never reaching the wrong conversation, and the artifact iframe being refused. A UI without these checks is not "terminal done".
