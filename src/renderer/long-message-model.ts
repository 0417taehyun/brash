/** The start of a long message to show folded, or null when it should show whole. */
export function messageHead(text: string, isFoldedAlways = false): string | null {
  if (!isFoldedAlways && text.length <= 1200 && text.split('\n').length <= 16) return null;
  const body = text.replace(/^\s*\n/, '');
  const head = body
    .split('\n')
    .slice(0, 8)
    .join('\n')
    .slice(0, 600)
    .replace(/[\uD800-\uDBFF]$/, '')
    .trimEnd();
  return head.length < body.trimEnd().length ? `${head}…` : null;
}
