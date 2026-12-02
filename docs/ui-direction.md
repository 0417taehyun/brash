# UI direction

User decision: Classic is the baseline. Keep project/session history on the left, conversation and composer in the center, and current-session tabs across the top. Other preview layouts are retained only for reference; do not require another design selection.

Appearance supports light, dark, and system modes through Astryx Theme. The current mock defaults to system and holds the choice while the page is open. Production preference persistence belongs in the later settings implementation.

## Viewer and documents

The product is Bring out of a Shell; the app is Brash. Screens say "대화" for both a Native Session (stored by the Provider) and an App Session (recorded by the app). See `GLOSSARY.md` for the status of every term.

The Viewer tab opens Document References: HTML files that the selected conversation's records point to, such as interactive prototypes, rendered documents and diagrams. A reference is not proof that the conversation created the file. When a reference is an Unbuilt Source (`<dir>/src/<name>.html`, not a whole HTML document) and a built `<dir>/<name>.html` exists, the Viewer lists and opens the built file instead; a lone fragment is labelled "빌드 전 원본 / unbuilt source". Equal file names show their parent folder.

An Artifact is narrower: a versioned output created by an app Run, with an origin run and version. A live preview of a running development server is proposed, not implemented; its content may change and is not an immutable reviewed version.

The Observability tab explains the executions, tools, time, usage and feedback behind these results with one Swimlane timeline for both CLI history and app runs: actor lanes (user, waiting, agent run per Provider and role, skills, tools, host), a range of one user request or one run (or all), a real time axis when every item has a start time and an order axis otherwise. Do not duplicate an entire monitoring interface inside the Viewer.

## Later: region-based change requests

User explicitly deferred this capability. Record it without implementing it now.

1. Select a rectangular region of a preview or screenshot and write a chat request.
2. Attach artifact/version identity, screenshot, viewport, scroll position and selected rectangle to that request. If the live view changes, mark its reference stale rather than silently retargeting it.
3. Add DOM element information where preview instrumentation permits access.
4. Enrich with React component/source location only for supported instrumented projects. React inspection alone does not guarantee a unique source edit target. A rectangle may contain multiple components, generated content, portals or canvas pixels; static HTML need not use React.
5. The user submits the request; selection alone does not start a modification. Preserve the original version and show the resulting version for comparison.

Keep arbitrary artifact content isolated from privileged Electron APIs. Cross-origin or sandboxed previews require an explicit inspection bridge or a screenshot-based fallback; do not weaken isolation just to traverse DOM.

This sequence is a design proposal for later steps, not a newly committed MVP acceptance requirement.

## Sources

- React Developer Tools: https://react.dev/learn/react-developer-tools — supported component inspection.
- MDN iframe contentDocument: https://developer.mozilla.org/en-US/docs/Web/API/HTMLIFrameElement/contentDocument — same-origin restrictions on DOM access.
