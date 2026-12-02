# Region change request

Status: deferred by the user; recorded, not built.

## Problem

In the Viewer, the user wants to draw a box over part of a design or screenshot and ask for a change to only that part. Today a request can only describe the region in words.

## Proposal

1. Select a rectangle on a preview or screenshot and write a request in the chat.
2. Attach the document and version, a screenshot, viewport, scroll position and the rectangle. If the live view changes, mark the reference stale instead of silently retargeting it.
3. Add DOM element information where preview instrumentation allows it.
4. Add React component or source location only for supported, instrumented projects. A rectangle may cover several components, generated content, portals or canvas pixels, and static HTML need not use React.
5. Selecting does not start a change; the user sends the request. Keep the original version and show the result next to it.

Previews stay isolated from privileged Electron APIs. A cross-origin or sandboxed preview needs an explicit inspection bridge or a screenshot-only fallback; isolation is not weakened to read the DOM.

## Terms

- Region Annotation: a user comment tied to a document version, screen coordinates and a screenshot. Selecting a region neither runs a change nor pins a source location.
- Live Preview: the current screen of something running, such as a development server. It can change, so it is not a fixed review target.

## Open questions

- Is a screenshot plus rectangle enough for the first version, or is DOM information needed?
- Should this be part of evidence-linked feedback (a region is one kind of target)?

## Sources

- [React Developer Tools](https://react.dev/learn/react-developer-tools): what component inspection supports.
- [MDN `contentDocument`](https://developer.mozilla.org/en-US/docs/Web/API/HTMLIFrameElement/contentDocument): same-origin limits on reading an iframe's DOM.
