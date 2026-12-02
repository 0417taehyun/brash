# Coding standards

These rules apply to product code and design previews unless an exception is named below. A design preview (`src/renderer/*-preview.tsx`) is a design artifact, not evidence of a working Electron or Provider integration.

## Language and naming

Use TypeScript with strict checking. `unknown` values from CLI output, IPC, files, or generated UI must be validated at their boundary before use. Do not introduce `any`, non-null assertions, or casts to bypass a failed check; lint rejects type assertions. Model distinct states with discriminated unions rather than overlapping booleans. Use `import type` for type-only dependencies. Keep names in the domain vocabulary in `GLOSSARY.md`; use PascalCase for types/components and camelCase for values/functions. Use kebab-case file names. Let Prettier decide whitespace and quotes.

The generated theme files are the only JavaScript in `src/`. Astryx maintains them; do not edit them by hand. See [Generated themes](docs/architecture.md#generated-themes).

## Errors, cancellation, and evidence

Do not swallow exceptions or turn failed/unknown Provider results into success. Distinguish requested cancellation from confirmed termination. Keep request IDs, run IDs, and target versions when passing responses. A user's acceptance of a finding does not authorize a modification run. Unknown usage is not zero. A simulated demo result must be labelled as simulated.

Never log credentials or full authentication responses. Provider output, paths, and tool arguments may contain private data: production logging requires an explicit redaction and retention policy first. No model/network calls from deterministic CI tests.

## Architecture

Follow [the layer contract](docs/architecture.md). Dependency-cruiser checks imports and cycles, including type-only imports. Put interfaces for side effects in application code and implement them in adapters; compose in main. Renderer imports only renderer code, shared transport contracts, and its UI libraries. Do not create placeholder implementations for future Providers or generic frameworks without a demonstrated need.

## UI

Use Astryx components with the `brash-linear` theme. Change colours, spacing or one kind of part through the Astryx theme editor, never with page-level overrides. Read component props through the project CLI. Follow the generated Astryx instructions in `AGENTS.md`. Prefer short user-facing choices and progressive disclosure; never expose implementation jargon unless it helps a decision. Use actual controls with accessible names and visible focus. Color cannot be the sole state indicator. Loading, failure, cancellation, empty, and stale-review states are part of the flow. UI alternatives remain prototypes until the user selects a direction.

## Tests and dependencies

Test public behavior at a stable boundary. Architecture tests execute the actual CLI against intentionally invalid temporary source trees, one failing example per protected boundary; `npm run architecture` on the real source is the valid case. Prefer a lint or dependency rule over a test when a rule can block the mistake. Tests must not mutate user workspaces or use real provider credentials. Add behavior tests with production functionality; a passing foundation suite is not product verification.

Pin direct package versions, keep `package-lock.json`, and use `npm ci` in CI. Explain additions in the change. Do not commit generated output, credentials, logs, or local HTML review artifacts. Run `npm run check` and `npm run preview:export` before handoff. `npm run check` runs formatting, ESLint, TypeScript, dependency rules, tests, both bundles and the theme check, with no network or model calls. Do not claim remote CI, browser QA, or a real macOS run passed when only local static checks ran.
