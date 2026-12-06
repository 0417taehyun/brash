import {
  createMarkdownPlugin,
  createMarkdownTextTransform,
  markdownSoftBreaksPlugin,
} from '@astryxdesign/core/Markdown/plugins';

const cjk = /[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

const boldNextToCjkLetters = createMarkdownPlugin({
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

export const markdownPlugins = [boldNextToCjkLetters];
export const userMarkdownPlugins = [markdownSoftBreaksPlugin, boldNextToCjkLetters];
