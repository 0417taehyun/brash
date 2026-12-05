import type { KeyboardEvent } from 'react';
import { isImeKeyEvent } from '@astryxdesign/core/utils';
import { listEdit } from './composer-list-model.js';

/** What an element adds to the draft as ChatComposerInput serializes it, or null for a plain wrapper. */
function atomText(element: Element): string | null {
  if (element.hasAttribute('data-astryx-token'))
    return element.getAttribute('data-astryx-token-value') ?? '';
  return element.tagName === 'BR' ? '\n' : null;
}

function textOf(node: Node): string {
  return Array.from(node.childNodes, (child) =>
    child instanceof Text
      ? child.data
      : child instanceof Element
        ? (atomText(child) ?? textOf(child))
        : '',
  ).join('');
}

/** The DOM point at a draft offset, inside text where possible so an IME composes there. */
function pointAt(root: Node, offset: number): [Node, number] {
  let left = offset;
  const find = (node: Node): [Node, number] | null => {
    for (const [index, child] of Array.from(node.childNodes).entries()) {
      if (child instanceof Text) {
        if (left <= child.length) return [child, left];
        left -= child.length;
      } else if (child instanceof Element) {
        const atom = atomText(child);
        if (atom === null) {
          const found = find(child);
          if (found) return found;
        } else if (left < atom.length) {
          return [node, left === 0 ? index : index + 1];
        } else {
          left -= atom.length;
        }
      }
    }
    return null;
  };
  return find(root) ?? [root, root.childNodes.length];
}

/**
 * Markdown lists in the composer: Shift+Enter continues or ends a list, Tab and Shift+Tab nest
 * an item. Edits go through the browser's editing commands so native undo keeps working.
 */
export function onComposerListKey(event: KeyboardEvent<HTMLDivElement>): void {
  const key =
    event.key === 'Enter' && event.shiftKey
      ? 'newline'
      : event.key === 'Tab'
        ? event.shiftKey
          ? 'outdent'
          : 'indent'
        : null;
  if (!key || event.altKey || event.ctrlKey || event.metaKey) return;
  if (isImeKeyEvent(event.nativeEvent)) return;
  const editable = event.currentTarget;
  const selection = window.getSelection();
  const caretNode = selection?.focusNode;
  if (!selection?.isCollapsed || !caretNode || !editable.contains(caretNode)) return;
  const before = document.createRange();
  before.setStart(editable, 0);
  before.setEnd(caretNode, selection.focusOffset);
  const edit = listEdit(textOf(editable), textOf(before.cloneContents()).length, key);
  if (!edit) return;
  event.preventDefault();
  const range = document.createRange();
  range.setStart(...pointAt(editable, edit.start));
  range.setEnd(...pointAt(editable, edit.end));
  selection.removeAllRanges();
  selection.addRange(range);
  // insertText would turn a line break into a new <div>, which the composer drops from its text.
  if (edit.text.startsWith('\n')) document.execCommand('insertLineBreak');
  const text = edit.text.replace(/^\n/, '');
  document.execCommand(text ? 'insertText' : 'delete', false, text);
  if (edit.caret !== edit.start + edit.text.length)
    selection.collapse(...pointAt(editable, edit.caret));
}
