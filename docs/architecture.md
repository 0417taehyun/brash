# Architecture boundary contract

Status: source dependency rules are enforced. The macOS live demonstration now has Electron main/preload, a Classic renderer, official Claude SDK and Codex App Server adapters, local session storage and isolated artifact previews. Empty domain modules are intentional; do not add wrappers merely to fill the diagram.

```mermaid
flowchart LR
  Renderer[renderer / UI] --> Contracts[contracts / IPC data]
  Preload[preload / narrow bridge] --> Contracts
  Main[main / composition] --> Adapters[adapters / processes and storage]
  Main --> Application[application / use cases and ports]
  Adapters --> Application
  Application --> Domain[domain / task and review rules]
  Application --> Contracts
```

These arrows are source imports. Renderer/preload/main communication at runtime is IPC, not a permission to import each other's implementation.

| Layer         | Owns                                                          | Allowed internal imports                       |
| ------------- | ------------------------------------------------------------- | ---------------------------------------------- |
| `domain`      | Pure task, run, finding, disposition rules                    | domain                                         |
| `contracts`   | Serializable requests/events shared across process boundaries | contracts                                      |
| `application` | Use cases and side-effect port interfaces                     | application, domain, contracts                 |
| `adapters`    | CLI protocols, process control, persistence implementations   | adapters, application, domain, contracts       |
| `main`        | Electron lifecycle and dependency composition                 | main, adapters, application, domain, contracts |
| `preload`     | Narrow context bridge only                                    | preload, contracts                             |
| `renderer`    | Astryx UI, view state, explicit user actions                  | renderer, contracts                            |

Domain, contracts, and application cannot import Node or external packages. Adapters and main may use runtime dependencies. Preload may import Electron but no Node built-ins or other external packages; file/process work belongs in main/adapters. Renderer cannot import Node built-ins or Electron. Dependency-cruiser also detects literal `process.getBuiltinModule` calls; ESLint prohibits direct Node globals in renderer. All source import cycles and unresolved imports fail the architecture check, including type-only edges.

Generated `src/astryx-themes.js` and the theme folders it imports under `src/themes/` are a narrow exception permitted from renderer. They contain only Astryx theme registration and theme definitions, and may import only each other and packages (`generated-themes-stay-isolated`, covered by `tests/architecture.test.mjs`). This exception does not open renderer access to arbitrary source roots. A source file with no imports can evade the layer-path edge rule; reviewers must still keep new files in the named layers.

## What static checks do not prove

Import checks cannot prove runtime IPC sender authorization, message validation, sandbox settings, HTML isolation, spawned process cleanup, or filesystem confinement. Indirect runtime loading and unsafe behavior inside dependencies also require review. These need actual P0/P1 execution evidence. A read-only prompt or worktree is not a security boundary.

For Electron implementation, keep renderer Node integration disabled and context isolation/sandbox enabled. Validate IPC inputs and origins in privileged code. Never expose a generic arbitrary-command or arbitrary-filesystem bridge. The separate desktop entry applies these settings and validates main-frame IPC senders; live Electron tests exercise them. The original design-preview remains a renderer-only simulation. This does not prove a production-wide sandbox or every Provider subprocess behavior.

## Changes to the boundary

First change the table and test a forbidden example and an allowed example. Then update `.dependency-cruiser.cjs`. Do not disable a broad rule to make one import pass. Record any narrow exception with its scope and reason. Capability support and provider-specific protocol details belong in adapters; the UI must show unsupported or unknown states truthfully.

## References

- [Dependency-cruiser rules](https://github.com/sverweij/dependency-cruiser/blob/main/doc/rules-reference.md): import, cycle, and dependency-type matching.
- [Typed linting](https://typescript-eslint.io/getting-started/typed-linting/): project-aware TypeScript checks.
- [Electron security](https://www.electronjs.org/docs/latest/tutorial/security): runtime isolation and IPC constraints.

## Live demonstration boundaries

The preload exports named session, attachment, message, approval, cancellation, review and artifact operations. It exposes neither raw IPC nor arbitrary filesystem/command execution. Main validates each incoming argument and exact sender/frame URL. Renderer loads from brash-app; untrusted HTML loads from brash-preview in a sandboxed iframe without same-origin access, with a separate restrictive CSP and denied network/navigation permissions.

Artifact reads and attachment source/destination opens use Darwin O_NOFOLLOW_ANY, rejecting symlinks in all path components at OS open time; final-component-only O_NOFOLLOW was insufficient under concurrent parent replacement. The actual desktop runtime is restricted to macOS. Linux CI does not certify this macOS guarantee.

Implementation tools: Claude is constrained to file reads/writes/edits/questions with host approvals; Codex uses workspace-write/untrusted approvals. Reviewers receive copied files and sent attachments, not the writable original workspace. Claude has read tools only. Codex receives text snapshot context and environments:[], plus native image input when present. This is capability restriction for a bounded demo, not a claim of total OS isolation.

Local sessions store user conversation and Provider results. JSONL records execution metadata, reported usage and artifact versions. Store failures before execution roll back pending state; failed approval persistence preserves the request for retry. Cancellation is confirmed only after the Provider runner's cleanup succeeds; cleanup errors remain failed.

## Inline explanation boundary

Application DesktopService owns use cases through SessionStore, DesktopWorkspace, ID and Provider ports; main only composes implementations. The bounded A2UI parser in contracts validates the same serialized wire input for host and renderer. The custom explanation catalog is an allowlist, never remote-loaded code. Renderer maps it to Astryx and SVG. Complete JSONL messages stream progressively; incomplete/unsupported messages remain pending or show errors.

A diagram selection request carries only run/surface/component/item IDs through the existing validated send IPC. Application resolves the actual event from the newest completed run, constructs the canonical A2UI action and persists it before Provider execution. UI cannot supply action context or replace the selected instruction. Follow-up runs enforce read-only Provider capabilities. Prior or already consumed diagrams cannot initiate another action, although they remain readable in history.

## Existing Provider history

CLI-owned history has separate serializable session/message contracts and a read-only port. Application forwards history use cases; adapters use the installed SDK/App Server's list/read interfaces and retain discovered IDs and scoped opaque pagination cursors. Renderer supplies Provider/session IDs, never file paths. Preload validates returned history structures; main validates the same exact sender/frame rules as other IPC. History errors remain separate from app state and per Provider.

Original histories never become fabricated app Runs. Listing/reading does not issue a model turn or native resume command. Transcript paging preserves Provider chronology; nontext and tool records are described without executing content. Application shutdown waits for both active Provider runs and history-reader cleanup and retains failures from both.

Explicit continuation validates discovered native metadata and an existing canonical workspace, then persists an app binding to the owning Provider and native ID. Preparing that binding makes no model call. On send, the owner resumes the same native ID; only the new prompt and app-only review context are supplied, without replaying old native messages. Adapters verify the returned native ID before continuing. Cross-provider reviews never inherit this binding. Current app tool/approval restrictions remain in force.

Saved bindings may rediscover their source through up to 100 official list pages after restart; undiscovered arbitrary IDs are rejected. Missing projects or unavailable source records fail visibly. The application prevents concurrent runs on the same workspace or native binding; concurrent writers in external terminal processes remain unverified. New unbound app sessions retain bounded replay behavior.

## Composer capability boundary

Model and skill catalogs are application ports implemented through installed official CLI metadata APIs. They start no user turn. Main binds discovery to a known session workspace; renderer supplies no path. Async refresh generations prevent stale results replacing newer model/skill selections. Preload validates DTOs; send validates model/effort against discovered options and resolves an opaque skill ID in the owning Provider/workspace. Run records preserve requested model, effort and skill ID. Native Provider ownership cannot change. A user may prepare an editable context brief and explicitly create a new conversation with another Provider; the source binding remains intact. Preparation and confirmation issue no model turn. The first target send includes the persisted brief, never the source native ID. The brief is a bounded deterministic excerpt, not a generated semantic summary. A2UI follow-ups and retries preserve their source configuration and cannot inherit a selected skill.

Explicit Claude skills use native slash dispatch: the first user text is /name plus user arguments, verbatim prompts are disabled only for that selected turn, and existing application context is appended through the SDK system prompt. The adapter rechecks the selected command before releasing the user prompt. Hooks and inline skill shell expansion are disabled; strict empty MCP, exact Skill-tool permission checks and existing tool restrictions remain. Isolated official-CLI tests capture expansion of user-only global/project skills at a local synthetic API; no external model is called. Codex receives an official typed skill input with a host-resolved path. Unsupported skill operations remain unavailable. Catalog presence is not proof of account entitlement or arbitrary skill compatibility.

The sidebar alternatives remain synthetic prototypes. The selected focused-project direction is now integrated into the actual desktop renderer (see below); browsing does not mutate CLI history. Project-level .brash navigation metadata is not implemented.

## Actual desktop navigation, observations and memory

The desktop renderer now uses the focused project navigation rather than the sidebar prototype. It combines already-loaded native history and app bindings by Provider/native session ID; project filtering uses the canonical project path. Dates represent latest activity, not an invented creation date. Provider pagination and failures remain visible. Settings persist an explicit system/ko/en preference separately from the resolved locale. Observability remains the agreed feature name in both locales; controls, role labels and native picker titles follow the selected language.

Run observations persist host and adapter lifecycle facts with span/native IDs, source, received time and optional native time. Tool requests and results can be correlated when the Provider supplies IDs; a selected skill is a request, not proof that every internal workflow step ran. One Swimlane timeline (`renderer/swimlane.tsx` over the pure `renderer/swimlane-model.ts`) draws both CLI history evidence and app runs as actor lanes, scoped to one user request or run, on a time axis only when every item has a start time and an order axis otherwise; derived response spans are marked as derived. Codex history times come from App Server `startedAtMs`/`completedAtMs`. Historical runs without structured observations remain unknown. Session-level usage is labelled as such and cannot be summed as per-turn consumption. Structured events exclude raw tool arguments and tool outputs.

MemoryService owns versioned global/project note, glossary and feedback entries through MemoryStorePort. The app-private atomic store is separate from Provider histories and does not require a project .brash directory. Main resolves project scope from a known session; renderer cannot supply arbitrary paths. A saved entry is included only when the user enables it. Subsequent conversation and review requests include the enabled context, with entry IDs/revisions recorded in observations. Inclusion does not prove agent compliance, learning effectiveness or model weight updates. Existing CLI skill memories are not automatically imported. Unsaved editor drafts survive tab/session/entry switching in the current window; they are not durable until saved. Explicit discard restores the loaded entry and allows reloading a stale version.

## Interactive artifact workspace

The actual Viewer tab opens HTML referenced by the selected session, with a searchable document selector. The project-wide artifact catalog remains internal to review snapshots and does not determine Viewer membership. Missing and unreadable references are explicit; unrelated project images and source files are not presented as session outputs. Users can also explicitly open an HTML document outside the project through the OS file picker. These opened references remain in the current app window; they are not copied into a project or persisted as generated artifacts across app restarts.

Each HTML preview has a random origin and a host-registered canonical asset directory. Relative HTML, JavaScript, CSS, images and fonts can load inside that directory. Registration for project artifacts must remain inside the known workspace; subsequent reads use the pinned canonical path with Darwin O_NOFOLLOW_ANY, preventing a directory symlink replacement from redirecting resource reads. Hidden paths, traversal and unsupported resource extensions are rejected. Each resource is limited to 5 MB. HTML document versions hash the document, not its whole asset directory; assets are read at preview time. Refresh rereads the selected external HTML through its registered token. Resource failures are surfaced in the app.

Both the iframe and response CSP sandbox the preview without same-origin authority; Node, the desktop bridge, network connections, top navigation, popups and privileged IPC remain unavailable. This is a local interactive document viewer, not an internet browser or development-server integration. JSON fetch, PDF preview and file:// links are not supported. Users can directly open another HTML document through the picker. Read-only history inspection registers opaque document IDs against canonical local paths; the renderer cannot supply an arbitrary file path to open a historical document.

## Historical evidence and cross-provider handoff

Viewer and Observability are available for native history before resume. The official discovered-session registry authorizes reads. For Claude, an exact registered native JSONL file may supply bounded historical evidence omitted from the SDK compacted active transcript. This evidence is explicitly labelled as including precompaction records and branches, not a reconstructed active conversation. Native tool IDs correlate requests/results; absent native times remain unknown. Historical evidence is not converted into fabricated application Runs. HTML references are resolved within that session's workspace or their explicit local locations, never collected by recursively scanning the project/home directory.

The collapsed navigation rail mounts only supported icon items, removing custom search forms and footer text from the collapsed tree. The full sidebar remains accessible through expansion and the narrow-screen drawer. Header language settings sit next to appearance; system/ko/en remain persisted choices.
