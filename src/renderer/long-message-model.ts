/** The start of a long message to show folded, or null when it should show whole. */
export function messageHead(text: string, isFoldedAlways = false): string | null {
  const lines = text.split('\n');
  if (!isFoldedAlways && text.length <= 1200 && lines.length <= 16) return null;
  const head = lines
    .slice(0, 8)
    .join('\n')
    .slice(0, 600)
    .replace(/[\uD800-\uDBFF]$/, '')
    .trimEnd();
  return head.length < text.trimEnd().length ? `${head}…` : null;
}
