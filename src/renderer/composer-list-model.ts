/** Replace `value[start, end)` with `text`, then put the caret at `caret`. */
export interface ComposerEdit {
  start: number;
  end: number;
  text: string;
  caret: number;
}

/** The composer keys that act on a Markdown list line: Shift+Enter, Tab and Shift+Tab. */
export type ListKey = 'newline' | 'indent' | 'outdent';

interface ListItem {
  indent: number;
  /** Length of the indentation, the marker and the space after it. */
  prefix: number;
  /** The bullet, or the `.` or `)` after an ordered item's number. */
  mark: string;
  number: number | undefined;
}

function parseItem(line: string): ListItem | null {
  const match = /^( *)(?:([-*+])|(\d{1,9})([.)])) /.exec(line);
  if (!match) return null;
  const [whole, indent = '', bullet, digits, delimiter = ''] = match;
  return {
    indent: indent.length,
    prefix: whole.length,
    mark: bullet ?? delimiter,
    number: digits === undefined ? undefined : Number(digits),
  };
}

function prefixText(indent: number, item: ListItem, number: number | undefined): string {
  return `${' '.repeat(indent)}${number ?? ''}${item.mark} `;
}

/**
 * How a list key changes the draft at a collapsed caret, or null to leave the key alone.
 * The newline key continues the list, or ends it on an item with only its marker; Tab nests
 * an item under the one above it by that item's marker width, so CommonMark nests it.
 */
export function listEdit(value: string, caret: number, key: ListKey): ComposerEdit | null {
  const lineStart = value.slice(0, caret).lastIndexOf('\n') + 1;
  const newline = value.indexOf('\n', caret);
  const lineEnd = newline === -1 ? value.length : newline;
  const line = value.slice(lineStart, lineEnd);
  const item = parseItem(line);
  if (!item) return null;
  const prefixEnd = lineStart + item.prefix;
  const above = (test: (other: ListItem) => boolean): ListItem | undefined =>
    value
      .slice(0, lineStart)
      .split('\n')
      .reverse()
      .map(parseItem)
      .find((other): other is ListItem => other !== null && test(other));
  const replacePrefix = (indent: number, number: number | undefined): ComposerEdit => {
    const text = prefixText(indent, item, number);
    return {
      start: lineStart,
      end: prefixEnd,
      text,
      caret: Math.max(caret, prefixEnd) + text.length - item.prefix,
    };
  };
  const outdent = (): ComposerEdit | null => {
    const parent = above((other) => other.indent < item.indent);
    const indent = parent?.indent ?? 0;
    if (indent === item.indent) return null;
    const number =
      item.number !== undefined && parent?.number !== undefined ? parent.number + 1 : item.number;
    return replacePrefix(indent, number);
  };

  switch (key) {
    case 'newline': {
      if (caret < prefixEnd) return null;
      if (line.slice(item.prefix).trim() === '') {
        if (item.indent > 0) return outdent();
        return { start: lineStart, end: lineEnd, text: '', caret: lineStart };
      }
      const next = `\n${prefixText(item.indent, item, item.number === undefined ? undefined : item.number + 1)}`;
      return { start: caret, end: caret, text: next, caret: caret + next.length };
    }
    case 'indent': {
      const sibling = above((other) => other.indent <= item.indent);
      // Nothing to nest under: Tab keeps moving focus, so the keyboard is never trapped.
      if (!sibling || sibling.indent < item.indent) return null;
      return replacePrefix(sibling.prefix, item.number === undefined ? undefined : 1);
    }
    case 'outdent':
      return outdent();
  }
}
