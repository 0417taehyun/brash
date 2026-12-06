# Glossary

The product is Bring out of a Shell; the app is Brash (**BR**ing out of **A** **SH**ell). The package, `brash-app://` and storage keys use `brash`.

This lists terms the app implements. Proposed terms are defined in [docs/proposals/](docs/proposals/) and [Product principles](docs/product-principles.md#terms-not-built-yet). The Korean name after a slash is what the screen shows.

## Core

| Term                 | Meaning                                                                                                   | Not to confuse with                                     |
| -------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Bring out of a Shell | Runs local coding agents in an Electron UI and links their interactions, documents and records            | Not a general OS shell or a GUI for every CLI           |
| Provider             | An agent tool with its own run, conversation and permission rules: Claude Code or Codex                   | A model vendor                                          |
| Provider Adapter     | Turns a Provider's run and control protocol into the app's internal contract                              | A JSON output parser alone                              |
| Workspace            | The project folder the user chose, and its working context                                                | An OS security boundary                                 |
| Conversation / 대화  | The only word the screen uses for both kinds of session below                                             | Never mix "세션" or "Session" into the screen           |
| Native Session       | A conversation the Provider stores itself, read and resumed by its original ID                            | A process lifetime                                      |
| App Session          | The conversations, runs and documents the app records in one Workspace (the `Session` type in code)       | May link to a Native Session but is stored separately   |
| Run                  | One attempt to handle a request; start, end, failure and usage belong to it                               | A retry is a new Run                                    |
| Turn                 | One agent response cycle to user input; history is read one user request at a time                        | A single tool call                                      |
| Event                | A fact observed in a run                                                                                  | UI state or a user command                              |
| Command              | An action the user or app asks a Provider to do: send, cancel, answer                                     | Asking is not succeeding                                |
| Interaction Request  | A question, choice or approval that needs the user's answer, with a request ID and expiry or cancel state | An ordinary chat message                                |
| Approval             | A permission decision for a file change or command                                                        | Answering a question, or liking a result                |
| Artifact             | An output an app Run created, with its source run and version                                             | HTML a conversation only points to (Document Reference) |
| A2UI                 | A protocol in which the agent declares UI structure and data                                              | A CLI streaming protocol or arbitrary HTML              |
| Skill                | Instructions and resources that help an agent do a specific job                                           | An event or hook the app guarantees                     |
| Feedback             | The user's rating or change request on a result, task or tool action; the `feedback` kind of memory       | Inferred emotion                                        |
| Memory / 메모리      | Saved notes, terms and feedback a later run can include                                                   | A full log, or verified facts                           |
| Harness              | The system around the model that manages runs, permissions, context, records and checks                   | The model                                               |
| Observability        | Explaining a run by linking events, state, tools, documents, usage and feedback                           | Saving a JSONL file                                     |
| JSONL                | One JSON record per line                                                                                  | A session model, search database or observation system  |
| Usage                | Input, output and cache amounts a Provider reported                                                       | Missing is unknown, not zero; not cost                  |
| Projection           | Screen data computed from events, such as spans and lane layout                                           | The original events; it can be rebuilt                  |

Relations: Workspace → App Session → Run → Event. A Run links to a Native Session, Interaction Requests, Artifacts and Usage. An App Session holds implementation and review runs; a cross-provider review runs in its own Native Session.

## Cross-provider review

- Cross-provider Review / 교차 리뷰: one Provider reviews another's output. Using a different model does not guarantee independence.
- Implementation Run / 구현 실행: creates or changes output for the requirements; either Provider can do it.
- Review Run / 리뷰 실행: checks a fixed output version against requirements and evidence, in a separate conversation and without write permission.
- Review Target / 리뷰 대상: the identifiable fixed version under review (`targetVersion`), not the changing working folder.
- Stale Review / 오래된 리뷰: a review whose target has since changed. Its findings stay, linked to their version.
- Review request is a user action that starts a review run; tool approval is a separate permission decision. Provider and model are separate fields: a different CLI does not prove a different model or version.

## CLI history and local runs

- Local-first / 로컬 중심: the UI, run management and app records stay on the user's machine; Provider model calls are unchanged.
- Authentication Mode / 인증 방식: the subscription login or API key the Provider uses. The app never changes it.
- Control Interface / 제어 인터페이스: the SDK, App Server or CLI I/O used to drive an existing agent; not a separate model service.
- CLI History / 기존 CLI 기록: the Native Sessions Claude Code and Codex keep. Reading never changes them; continuing adds a new turn.
- History Cursor / 기록 페이지 위치: an opaque position for the next page, valid only for its Provider and conversation.
- Native Resume / 원래 대화 재개: running a new turn on the stored conversation ID. Reading history and preparing to resume call no model.
- One Timeline / 한 줄 대화: a bound conversation's Brash runs and the record's messages Brash did not write (from a terminal), in time order. Brash's own rows are recognised by its run windows and, for Claude, an `entrypoint` other than `cli`.
- Open Elsewhere / 다른 곳에서 열린 대화: a live Claude Code terminal process holds the same Native Session; Brash does not send then, because both writing would split the record into two branches. Codex conversations use the Shared Server instead.
- Shared Server / 공유 서버: the Codex app-server daemon the Codex terminal UI uses. When it runs, Brash's Codex implementation runs join it, so the terminal and Brash write one live thread; Brash never starts it. A message sent during another client's turn waits in Codex's queue (앞 턴이 끝나면 이어서 보냅니다), and an approval answered in another client closes in Brash (다른 곳에서 답했습니다).
- Background Server / 백그라운드 서버: the separate process Brash starts that holds the Provider processes and live state; the app joins and leaves it, so closing the app does not stop a run, and 모든 작업 멈추고 끄기 does. Not the Codex Shared Server.
- Historical Evidence / 기존 실행 근거: tool requests, results, IDs, times and HTML references found in CLI history. For Claude it may include precompaction records and branches, which the screen does not label; it never becomes an app Run.
- Model Selection / 모델 선택 and Reasoning Effort / 추론 수준: a model ID and effort the Provider currently offers, or the CLI default. Effort values differ by model, and a listed model is not proof of access.
- Skill Invocation / 스킬 실행: asking the Provider to run a skill through its own skill input, picked from the `/` list or typed as `/name`. The picker is shared UI, not text substitution.
- Permission Mode / 권한 모드: the Claude Code mode a run starts in (`default`, `acceptEdits`, `plan`, `bypassPermissions`), chosen per conversation in the composer or taken from the user's `permissions.defaultMode`, else `default`. It decides which tool calls ask; Brash only shows the asks. Codex has none: its `config.toml` decides.
- Provider Handoff / 다른 에이전트로 이어가기: an editable context excerpt sent to a new conversation with the other Provider, leaving the original intact. Not a resume, a generated summary or a full copy.

## Viewer

- Viewer / 뷰어: the tab that opens HTML the selected conversation points to (designs, diagrams, documents) and lets the user use it. Not a list of every project file or image.
- Document Reference / 문서 참조: HTML a conversation's records name by path. Being referenced does not prove the conversation created it. When an openable file of the same name exists, missing copies resolved against the wrong folder are hidden without a notice.
- Unbuilt Source / 빌드 전 원본: a fragment at `<dir>/src/<name>.html`. If `<dir>/<name>.html` exists, the Viewer opens that instead; otherwise the fragment is labelled.
- Artifact Preview / 산출물 미리보기: viewing or using one Artifact version.

## A2UI

- A2UI Catalog / 화면 카탈로그: the components and events the agent and app agree on. `urn:brash:a2ui:explanation:1` covers flow diagrams and option comparisons, rendered with Astryx.
- A2UI Surface / 응답 화면: one identifiable structured view inside an agent reply; not a top tab or an HTML document.
- A2UI Action / 화면 선택 이벤트: a diagram item the user sent from a surface for explanation, linked to its surface and component; not a tool approval. A chosen choice card is sent as an ordinary user message instead.

## Observability

- Swimlane / 주체별 타임라인: time (or record order) across, lanes down. CLI history and app runs use the same view; the range is one user request, one run, or all.
- Lane / 레인: one actor and kind per row, such as "사용자 · 요청" or "Codex · 도구". Overlapping items drop to a new row.
- Actor / 주체: the user, an agent run (Provider and role), a skill, a tool, the host app, or waiting for approval or an answer.
- Time Axis / 시간축 and Order Axis / 순서축: time is used only when every item in range has a start time; otherwise order, with the count of untimed items. Bar length on the order axis is not time.
- Span / 실행 구간: one piece of work with a start and an end or progress state. A missing end stays missing; an end before its start is treated as missing and flagged with "!". Host received time is not tool run time.
- Response Span / 응답 구간: from a user request to the last record before the next request or the next notice that starts a turn (a background task notice, or a message from another conversation or agent, that arrived after the agent stopped). It is computed, so it is drawn dashed. The work after such a notice is its own computed span (알림 뒤 작업, After task notice), never a request. A notice that arrives while the agent works stays inside the span, and a failed task notice never marks a span failed.
- Overview Strip / 개요 띠: a small map above the timeline showing 8 times the visible range; drag its box to move, its edges to resize, or empty space to zoom.
- Zoom Path / 확대 경로: the zoom steps, such as "전체 › 17s › 5.3s". Click a step to go back; Esc goes up one. It changes only the time range.
- Tick Unit / 눈금 단위: the time one tick covers; choosing one resizes the visible range. Not on the order axis.
- Request List / 요청 목록: the left side of a history's Observability, one row per request (or 압축 후 이어짐, the span after a compacted summary) under a fixed 전체 row, sorted largest first by new tokens, total tokens, response time or tool calls. An interruption marks the row before it (중단); it is not a row.
- New Tokens / 새 토큰: input + cache write + output tokens. Total Tokens / 총 토큰: new tokens + cache reads. A request's value is its main-conversation model calls plus the sub-agents linked to it; an unknown part makes it "N 이상 · 일부 알 수 없음", never zero. Codex records have no usage per request, so Codex tokens are unknown.
- Model Call / 모델 호출: one assistant message of the main conversation with recorded usage, counted once per message id and bound to its request by record order. Sub-agents' own calls are not counted in it.
- Time Outside Tools / 도구 밖 시간: a Response Span's length minus the union of the tool and skill runs inside it (parallel runs count once). Derived (계산), not model time alone.
- Provenance / 관측 출처: whether a value was observed, derived or unknown. OBSERVED in a design preview is fixture data, not run evidence.

## Memory

- Global Glossary / 글로벌 용어집: user terms reused across projects, saved explicitly in Memory. A project-specific meaning is a separate project-scoped entry and never overwrites the global one. Collecting terms from skills automatically is proposed.
