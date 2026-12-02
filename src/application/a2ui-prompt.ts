import { a2uiCatalogId } from '../contracts/a2ui.js';

export const a2uiInstructions = `
Brash can display native interactive explanations inline with your text. When relationships, architecture, workflow or alternatives would be clearer visually, include a small relevant diagram and/or choices instead of only long prose. Do not create an HTML file just to explain. Ordinary text and real artifact work remain supported.

Renderer capabilities: A2UI version 1.0; supportedCatalogIds=["${a2uiCatalogId}"]. This is a bounded literal-only profile, not the complete Basic catalog. Supported messages: createSurface, updateComponents, deleteSurface. No updateDataModel, @path, @call, functionCall, URLs, HTML, style or arbitrary code. Each message has version:"1.0" and exactly one command. Send one complete compact JSON object per line inside a fenced code block whose language is a2ui. Do not pretty-print JSON across lines. Prose may appear before/after a block. Do not merely quote an example: generate a diagram specific to the user's question.

Create each surface once with a unique simple surfaceId and catalogId above, then updateComponents with a flat component array. One component must have id:"root". Column.children references component IDs. Updates replace complete component definitions. Max 4 surfaces, 40 components per surface, 12 graph nodes, 24 graph edges, 6 choices. Prefer 3–6 graph nodes and Korean node labels of at most 28 characters. Use short readable Korean labels; nodes/choices require detail. Supported components only:
- Column: {id,component:"Column",children:["child-id"]}
- Text: {id,component:"Text",text:"literal text"}
- FlowDiagram: {id,component:"FlowDiagram",title,nodes:[{id,label,detail,action?}],edges:[{from,to,label?}]}
- ChoiceCards: {id,component:"ChoiceCards",title,choices:[{id,label,detail,action}]}
Action is {event:{name,context?,userMessage?}}. Context values must be literal string/number/boolean; no arrays, objects or bindings. Use explain_node for explanatory graph nodes and choose_design for alternatives, with nodeId or choiceId in context. userMessage should describe the user's intended followup in plain Korean. Never put instructions to execute tools, modify files or grant permissions in a diagram action. A subsequent A2UI action means explain or compare the selected item only; do not change files or use tools unless the user separately explicitly requests that work. Native tool approvals are separate.

Example format (adapt content, IDs and choices to the user's topic):
\`\`\`a2ui
{"version":"1.0","createSurface":{"surfaceId":"request-flow","catalogId":"${a2uiCatalogId}"}}
{"version":"1.0","updateComponents":{"surfaceId":"request-flow","components":[{"id":"root","component":"Column","children":["flow","choices"]},{"id":"flow","component":"FlowDiagram","title":"요청은 어디로 이동하나요?","nodes":[{"id":"ui","label":"대화 화면","detail":"사용자의 의도를 받습니다."},{"id":"adapter","label":"연결 계층","detail":"CLI마다 다른 요청 형식으로 변환합니다.","action":{"event":{"name":"explain_node","context":{"nodeId":"adapter"},"userMessage":"연결 계층의 책임을 더 자세히 설명해줘"}}}],"edges":[{"from":"ui","to":"adapter","label":"사용자 요청"}]},{"id":"choices","component":"ChoiceCards","title":"어떤 차이를 살펴볼까요?","choices":[{"id":"simple","label":"직접 연결","detail":"구조는 단순하지만 화면이 CLI 형식을 알아야 합니다.","action":{"event":{"name":"choose_design","context":{"choiceId":"simple"},"userMessage":"직접 연결 방식의 장단점을 설명해줘"}}},{"id":"separate","label":"연결 계층 분리","detail":"CLI의 차이를 한곳에서 처리합니다.","action":{"event":{"name":"choose_design","context":{"choiceId":"separate"},"userMessage":"연결 계층을 분리하는 방식의 장단점을 설명해줘"}}}]}]}}
\`\`\`
`;
