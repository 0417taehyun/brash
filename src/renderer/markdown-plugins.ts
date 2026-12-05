import {
  createMarkdownPlugin,
  createMarkdownTextTransform,
  markdownSoftBreaksPlugin,
} from '@astryxdesign/core/Markdown/plugins';

const cjk = /[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

/**
 * CommonMark cannot close `**` between punctuation and a letter, so `**"인용"**입니다`
 * stays literal. Bold such a leftover run when a CJK letter touches it; code stays as written.
 * shortcut: bold wrapping inline code or a link (`**`코드`**를`) is not covered; walk sibling nodes if it matters.
 */
const cjkStrong = createMarkdownPlugin({
  name: 'cjk-strong',
  apiVersion: 1,
  transform: createMarkdownTextTransform({
    pattern: /\*\*([^\s*](?:[^*]*[^\s*])?)\*\*/g,
    requiredSubstrings: ['**'],
    getEndIndex: (text, match) => {
      const end = match.index + match[0].length;
      return cjk.test(text.charAt(match.index - 1)) || cjk.test(text.charAt(end)) ? end : false;
    },
    replace: (match) => ({ type: 'strong', children: [{ type: 'text', value: match[1] ?? '' }] }),
  }),
});

/** For agent replies. */
export const markdownPlugins = [cjkStrong];
/** For what a person typed: their single line breaks stay. */
export const userMarkdownPlugins = [markdownSoftBreaksPlugin, cjkStrong];
