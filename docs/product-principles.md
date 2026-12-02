# Product principles

Agent work you can understand and check.

## What the product is responsible for

Brash is a local harness that helps the user make an intent clear, see what the agent actually did and produced, understand the check results, and carry that into the next task. Model abilities keep changing; the app keeps requests, permissions, records, checks and the user's understanding consistent.

It does not promise deterministic model output. It makes explicit, and enforces in code where it can, the context version, available tools, approval rules, completion criteria, check commands, output versions and how results are handled. Replaying a record gives the same screen; rerunning a model does not give the same answer.

A good-looking graph is not the value. If the user cannot quickly answer "where did it fail?", "which version was checked?" and "did my feedback reach the next run?", Brash is only a log viewer.

## One example, end to end

In a login fix, the user and agent agree what "refresh token" means → that definition and the completion criteria go into the run's context → the user picks the failing test on the timeline → sees that check's input, output and target version → asks for an explanation if it is unclear → leaves feedback: "check the failure cases first" → the next run shows which criterion it used, next to the real test result.

When work is related, each feature links to the Task, Run, Span or artifact version it needs. A global term or a stand-alone study topic does not have to carry a run ID. Separate chat logs, term notes, lessons and feedback stores that are not linked make the user do the linking.

## Glossary

Interview-style requirement skills and term skills are conversations. Brash owns the shared contract that stores, searches and edits what they produce, so it survives a change of Provider.

Terms are global by default; a project-specific meaning is a project-scoped definition and never silently overwrites the global one. Words with several meanings (such as "session") are not merged by name: keep concept ID, aliases and language, scope, definition, source, version and status (candidate, confirmed by the user, retired). "Confirmed" means agreed in this context, not objectively true.

Not every conversation becomes knowledge. Show new candidates, conflicts and changes, and let the user edit or undo them. Link the definition version a run used, and send only the relevant definitions, in a way the user can check.

## Learning

A study skill can explain a concept. Brash links where the learning started (a run, failure or output) so the user can find it again, and keeps progress apart from run logs. Understanding a definition, a checked technical fact and an agent's explanation are different things. The user can also start learning on any topic unrelated to current work. Brash does not build a large learning platform first.

## Observation, feedback and improvement

Observation screens are built from facts the host or Provider reported. An A2UI diagram the model drew is commentary, not proof that a test passed. Failures, waiting for approval, unknowns, gaps and retries are never hidden.

Feedback attaches to a specific run, tool span, output version or explanation, and separates a correction of fact, a personal preference and a requested work standard. "Feedback exists → included in the next context → actually applied → checked" are separate states; saving feedback is not "learned".

The first improvement loop uses explicit user feedback and versioned run criteria. Emotion detection and automatic prompting come later. There is no weight training, so this is not reinforcement learning or self-training. Conflicting or old feedback needs scope, edits, expiry and withdrawal.

Success is judged by whether users can find the cause and the evidence, whether anything is falsely shown as done, whether feedback is reapplied or withdrawn correctly, and whether the same confusion keeps returning. There are no measured improvement numbers yet.

## Terms not built yet

- Task: a goal with completion criteria; one conversation may hold several, one task several runs.
- Feedback Signal: a hint for when to ask for feedback; never treated as the user's confirmed rating.
- Feedback Application: passing scoped feedback to a later run and linking proof it was applied. Saving and including feedback exist; checking it was applied does not.
- Finding and Disposition: a review result with claim, location, impact, evidence and status, and the user's accept, reject or defer decision with a reason. Accepting a finding does not start a change.
- Verification Evidence: a check that actually ran, with its result, steps to reproduce and target version. A model saying it checked is not evidence.
- Review Packet: requirements, completion criteria, target version, changes, check results and code access given to a reviewer, kept apart from the implementer's self-assessment.
- Learning Episode: learning that starts from a term, failure or document and links back to it.
- Self-improving Harness: updating work criteria, context and checks, with versions, from feedback and evidence. Not weight training, and not guaranteed to improve results.
