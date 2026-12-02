# Observability: what is left

Status: the Swimlane timeline is built for CLI history and app runs (see [Architecture](../architecture.md#navigation-observations-and-memory) and the [Glossary](../../GLOSSARY.md#observability)). The other observation designs (call tree, route map, artifact map, replay) stay design previews only.

## Questions the screen must answer

Which request is being handled? Who called which skill or tool? Why is it waiting? Where did it fail and what was retried? Which version was reviewed, and which output does feedback point to?

## Open gaps in the record

1. Approvals: `interaction.response.requested` is written to the JSONL log before the state is saved, so it must not be counted as a completed approval. Record request, answer attempt, save and delivery separately.
2. Two logs: run start, run end and answer requests go to `<session id>.jsonl`, while structured observations live in `sessions.json` (`Run.observations`). Replay and the live screen should come from one source.
3. Limits: a run keeps 1,000 observations and 500 UI events; dropped counts are shown, but not what was dropped.
4. Links: there is no task ID and no feedback target on observations yet, so feedback cannot point to a span. This is the start of evidence-linked feedback.
5. Usage: Codex reports thread totals; they are labelled session-level and never summed per turn. A per-run delta needs a valid baseline.

## Rules for the record

- Never guess a parent or dependency from time order; link only with explicit evidence.
- Keep native time and host received time apart; missing values stay unknown.
- No full prompts, file contents or environment variables in the log; sizes are bounded and secrets removed.
- A missing end is never filled in as success; retries get their own ID.
- The model's A2UI diagrams and "checked" claims are commentary, never run evidence.

## Open questions

- Keep the call tree, route map and artifact map designs, or drop them?
- Move all replay data into one append-only log before adding feedback targets?

## Sources

- [LangSmith observability concepts](https://docs.langchain.com/langsmith/observability-concepts): run, span, trace and thread.
