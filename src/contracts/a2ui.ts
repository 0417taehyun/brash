export const a2uiCatalogId = 'urn:brash:a2ui:explanation:1';
export type A2uiAction = {
  event: {
    name: string;
    context?: Record<string, string | number | boolean>;
    userMessage?: string;
  };
};
export type A2uiNode = { id: string; label: string; detail: string; action?: A2uiAction };
export type A2uiChoice = { id: string; label: string; detail: string; action: A2uiAction };
export type A2uiComponent =
  | { id: string; component: 'Column'; children: string[] }
  | { id: string; component: 'Text'; text: string }
  | {
      id: string;
      component: 'FlowDiagram';
      title: string;
      nodes: A2uiNode[];
      edges: { from: string; to: string; label?: string }[];
    }
  | { id: string; component: 'ChoiceCards'; title: string; choices: A2uiChoice[] };
export type A2uiSurface = { id: string; components: A2uiComponent[] };
export type A2uiBlock = { kind: 'text'; text: string } | { kind: 'surface'; surface: A2uiSurface };
export type A2uiReference = { surfaceId: string; componentId: string; itemId: string };
export type A2uiActionMessage = {
  version: '1.0';
  action: {
    name: string;
    surfaceId: string;
    sourceComponentId: string;
    timestamp: string;
    context: Record<string, string | number | boolean>;
    userMessage: string;
  };
};
export type A2uiParseResult = { blocks: A2uiBlock[]; errors: string[]; pending: boolean };

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function object(value: unknown): Record<string, unknown> {
  if (!isObject(value)) throw new Error('객체 형식이 아닙니다.');
  return value;
}
function fields(value: Record<string, unknown>, allowed: string[]) {
  if (Object.keys(value).some((key) => !allowed.includes(key)))
    throw new Error('지원하지 않는 필드가 있습니다.');
}
function label(value: unknown, limit = 2000): string {
  if (typeof value !== 'string' || !value.trim() || value.length > limit)
    throw new Error('텍스트가 없거나 길이 제한을 초과했습니다.');
  return value;
}
function id(value: unknown): string {
  const result = label(value, 120);
  if (
    !/^[a-zA-Z0-9_.:-]+$/.test(result) ||
    ['__proto__', 'prototype', 'constructor'].includes(result)
  )
    throw new Error('식별자 형식이 올바르지 않습니다.');
  return result;
}
function list(value: unknown, maximum: number, minimum = 1): unknown[] {
  if (!Array.isArray(value) || value.length < minimum || value.length > maximum)
    throw new Error('항목 개수가 허용 범위를 벗어났습니다.');
  return value;
}
function distinct(values: string[]) {
  if (new Set(values).size !== values.length) throw new Error('중복된 식별자가 있습니다.');
}
function parseAction(value: unknown): A2uiAction {
  const input = object(value);
  fields(input, ['event']);
  const event = object(input.event);
  fields(event, ['name', 'context', 'userMessage']);
  const context: Record<string, string | number | boolean> = {};
  if (event.context !== undefined) {
    const entries = Object.entries(object(event.context));
    if (entries.length > 12) throw new Error('선택 문맥이 너무 큽니다.');
    for (const [key, item] of entries) {
      id(key);
      if (typeof item === 'string') context[key] = label(item, 1000);
      else if (typeof item === 'boolean' || (typeof item === 'number' && Number.isFinite(item)))
        context[key] = item;
      else throw new Error('선택 문맥은 단순 값만 지원합니다.');
    }
  }
  return {
    event: {
      name: id(event.name),
      context,
      ...(event.userMessage === undefined ? {} : { userMessage: label(event.userMessage) }),
    },
  };
}
function parseComponent(value: unknown): A2uiComponent {
  const input = object(value);
  const componentId = id(input.id);
  switch (input.component) {
    case 'Column': {
      fields(input, ['id', 'component', 'children']);
      const children = list(input.children, 40).map(id);
      distinct(children);
      return { id: componentId, component: 'Column', children };
    }
    case 'Text':
      fields(input, ['id', 'component', 'text']);
      return { id: componentId, component: 'Text', text: label(input.text, 6000) };
    case 'FlowDiagram': {
      fields(input, ['id', 'component', 'title', 'nodes', 'edges']);
      const nodes = list(input.nodes, 12).map((value): A2uiNode => {
        const node = object(value);
        fields(node, ['id', 'label', 'detail', 'action']);
        return {
          id: id(node.id),
          label: label(node.label, 120),
          detail: label(node.detail),
          ...(node.action === undefined ? {} : { action: parseAction(node.action) }),
        };
      });
      distinct(nodes.map((node) => node.id));
      const edges = list(input.edges, 24, 0).map((value) => {
        const edge = object(value);
        fields(edge, ['from', 'to', 'label']);
        const from = id(edge.from);
        const to = id(edge.to);
        if (!nodes.some((node) => node.id === from) || !nodes.some((node) => node.id === to))
          throw new Error('연결선이 없는 노드를 가리킵니다.');
        return { from, to, ...(edge.label === undefined ? {} : { label: label(edge.label, 120) }) };
      });
      return {
        id: componentId,
        component: 'FlowDiagram',
        title: label(input.title, 200),
        nodes,
        edges,
      };
    }
    case 'ChoiceCards': {
      fields(input, ['id', 'component', 'title', 'choices']);
      const choices = list(input.choices, 6).map((value): A2uiChoice => {
        const choice = object(value);
        fields(choice, ['id', 'label', 'detail', 'action']);
        return {
          id: id(choice.id),
          label: label(choice.label, 120),
          detail: label(choice.detail),
          action: parseAction(choice.action),
        };
      });
      distinct(choices.map((choice) => choice.id));
      return { id: componentId, component: 'ChoiceCards', title: label(input.title, 200), choices };
    }
    default:
      throw new Error('지원하지 않는 도식 컴포넌트입니다.');
  }
}
function components(value: unknown): A2uiComponent[] {
  const parsed = list(value, 40).map(parseComponent);
  distinct(parsed.map((component) => component.id));
  return parsed;
}
function completeTree(surface: A2uiSurface): boolean {
  const entries = new Map(surface.components.map((component) => [component.id, component]));
  const visiting = new Set<string>();
  const visited = new Set<string>();
  let complete = true;
  const visit = (key: string, depth: number) => {
    if (visiting.has(key) || depth > 12)
      throw new Error('컴포넌트 연결이 순환하거나 너무 깊습니다.');
    const component = entries.get(key);
    if (!component) {
      complete = false;
      return;
    }
    if (visited.has(key)) return;
    visiting.add(key);
    if (component.component === 'Column')
      component.children.forEach((child) => visit(child, depth + 1));
    visiting.delete(key);
    visited.add(key);
  };
  visit('root', 0);
  // Check unmounted components too so a later update cannot reveal a hidden cyclic tree.
  for (const key of entries.keys()) visit(key, 0);
  const pending = ['root'];
  let expanded = 0;
  while (pending.length) {
    const key = pending.pop();
    if (key === undefined) break;
    if (++expanded > 200) throw new Error('도식의 실제 표시 개수가 제한을 초과했습니다.');
    const component = entries.get(key);
    if (component?.component === 'Column') pending.push(...component.children);
  }
  return complete;
}

export function parseA2uiText(text: string, final: boolean): A2uiParseResult {
  const blocks: A2uiBlock[] = [];
  const errors: string[] = [];
  if (text.length > 2_000_000)
    return { blocks: [], errors: ['응답이 도식 처리 크기 제한을 초과했습니다.'], pending: false };
  const surfaces = new Map<string, A2uiSurface>();
  let prose = '';
  let fence: { marker: string; a2ui: boolean } | undefined;
  let pending = false;
  let records = 0;
  const flush = () => {
    if (prose.trim()) blocks.push({ kind: 'text', text: prose });
    prose = '';
  };
  const record = (line: string) => {
    if (++records > 128 || line.length > 100_000)
      throw new Error('도식 메시지 한도를 초과했습니다.');
    const message = object(JSON.parse(line));
    if (message.version !== '1.0') throw new Error('A2UI 1.0만 지원합니다.');
    const commands = Object.keys(message).filter((key) => key !== 'version');
    if (commands.length !== 1) throw new Error('메시지에는 하나의 작업만 있어야 합니다.');
    const command = commands[0];
    if (!command) throw new Error('도식 작업이 없습니다.');
    const body = object(message[command]);
    const surfaceId = id(body.surfaceId);
    if (command === 'createSurface') {
      fields(body, ['surfaceId', 'catalogId', 'components']);
      if (body.catalogId !== a2uiCatalogId) throw new Error('지원하지 않는 도식 카탈로그입니다.');
      if (surfaces.has(surfaceId)) throw new Error('이미 생성된 화면 식별자입니다.');
      if (surfaces.size >= 4) throw new Error('한 응답에는 도식을 4개까지 표시합니다.');
      const surface = {
        id: surfaceId,
        components: body.components === undefined ? [] : components(body.components),
      };
      surfaces.set(surfaceId, surface);
      blocks.push({ kind: 'surface', surface });
    } else if (command === 'updateComponents') {
      fields(body, ['surfaceId', 'components']);
      const surface = surfaces.get(surfaceId);
      if (!surface) throw new Error('생성되지 않은 화면을 변경할 수 없습니다.');
      const updates = components(body.components);
      const merged = new Map(surface.components.map((component) => [component.id, component]));
      for (const component of updates) merged.set(component.id, component);
      if (merged.size > 40) throw new Error('화면의 컴포넌트 수가 제한을 초과했습니다.');
      surface.components = [...merged.values()];
    } else if (command === 'deleteSurface') {
      fields(body, ['surfaceId']);
      if (!surfaces.delete(surfaceId)) throw new Error('생성되지 않은 화면을 삭제할 수 없습니다.');
      const index = blocks.findIndex(
        (block) => block.kind === 'surface' && block.surface.id === surfaceId,
      );
      if (index >= 0) blocks.splice(index, 1);
    } else throw new Error('지원하지 않는 A2UI 작업입니다. 현재 프로필은 리터럴 값만 지원합니다.');
  };
  const lines = text.split('\n');
  for (const [index, raw] of lines.entries()) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    const newline = index < lines.length - 1 ? '\n' : '';
    if (!fence && !newline && !final && /^ {0,3}`{1,3}(?:a(?:2(?:u)?)?)?$/.test(line)) {
      pending = true;
      continue;
    }
    const opening = /^ {0,3}(`{3,}|~{3,})([a-zA-Z0-9_-]*)\s*$/.exec(line);
    if (!fence && opening) {
      const marker = opening[1];
      if (!marker) continue;
      fence = { marker, a2ui: opening[2] === 'a2ui' };
      if (fence.a2ui) flush();
      else prose += raw + newline;
      continue;
    }
    if (fence && new RegExp(`^ {0,3}${fence.marker[0]}{${fence.marker.length},}\\s*$`).test(line)) {
      if (!fence.a2ui) prose += raw + newline;
      fence = undefined;
      continue;
    }
    if (fence?.a2ui) {
      if (!line.trim()) continue;
      if (!newline && !final) {
        pending = true;
        continue;
      }
      try {
        record(line);
      } catch (error) {
        if (errors.length < 8)
          errors.push(
            `도식 ${records}번째 메시지: ${error instanceof Error ? error.message : '처리 실패'}`,
          );
      }
    } else if (
      !fence &&
      !newline &&
      !final &&
      /^ {0,3}`{1,3}(?:a(?:2(?:u(?:i)?)?)?)?$/.test(line)
    ) {
      pending = true;
    } else prose += raw + newline;
  }
  if (fence?.a2ui) {
    if (final) errors.push('도식 메시지 블록이 끝나기 전에 응답이 종료되었습니다.');
    else pending = true;
  }
  flush();
  const visible = blocks.filter((block) => {
    if (block.kind === 'text') return true;
    try {
      if (completeTree(block.surface)) return true;
      if (final) errors.push('도식의 root 또는 연결된 컴포넌트가 없습니다.');
      else pending = true;
    } catch (error) {
      errors.push(error instanceof Error ? error.message : '도식 연결 검사 실패');
    }
    return false;
  });
  return { blocks: visible, errors: errors.slice(0, 8), pending };
}

export function resolveA2uiAction(
  text: string,
  reference: A2uiReference,
  timestamp = new Date().toISOString(),
): A2uiActionMessage {
  const result = parseA2uiText(text, true);
  if (result.errors.length || result.pending)
    throw new Error('완성되지 않았거나 잘못된 도식에는 응답할 수 없습니다.');
  const block = result.blocks.find(
    (entry) => entry.kind === 'surface' && entry.surface.id === reference.surfaceId,
  );
  if (!block || block.kind !== 'surface') throw new Error('도식이 없거나 삭제되었습니다.');
  const component = block.surface.components.find((entry) => entry.id === reference.componentId);
  if (!component) throw new Error('도식 컴포넌트가 없습니다.');
  const visibleIds = new Set<string>();
  const visit = (key: string) => {
    if (visibleIds.has(key)) return;
    visibleIds.add(key);
    const entry = block.surface.components.find((value) => value.id === key);
    if (entry?.component === 'Column') entry.children.forEach(visit);
  };
  visit('root');
  if (!visibleIds.has(component.id))
    throw new Error('화면에 표시되지 않은 도식에는 응답할 수 없습니다.');
  const item =
    component?.component === 'FlowDiagram'
      ? component.nodes.find((node) => node.id === reference.itemId)
      : component?.component === 'ChoiceCards'
        ? component.choices.find((choice) => choice.id === reference.itemId)
        : undefined;
  if (!item?.action) throw new Error('선택 가능한 도식 항목이 아닙니다.');
  if (!Number.isFinite(Date.parse(timestamp)) || new Date(timestamp).toISOString() !== timestamp)
    throw new Error('선택 시각이 올바르지 않습니다.');
  return {
    version: '1.0',
    action: {
      name: item.action.event.name,
      surfaceId: block.surface.id,
      sourceComponentId: component.id,
      timestamp,
      context: item.action.event.context ?? {},
      userMessage: item.action.event.userMessage ?? `${item.label}: ${item.detail}`,
    },
  };
}
