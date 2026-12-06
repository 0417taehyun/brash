import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { parseMarkdownAst } from '@astryxdesign/core/Markdown/parser';

test('bold closes next to CJK letters after punctuation; code, escapes and other text keep CommonMark', async () => {
  await mkdir('dist', { recursive: true });
  const directory = await mkdtemp(resolve('dist/markdown-plugins-test-'));
  try {
    const packagesSharedWithThisParserSoAstryxLoadsOnce = 'external';
    await build({
      entryPoints: ['src/renderer/markdown-plugins.ts'],
      bundle: true,
      packages: packagesSharedWithThisParserSoAstryxLoadsOnce,
      platform: 'node',
      format: 'esm',
      outfile: join(directory, 'plugins.mjs'),
    });
    const { markdownPlugins } = await import(join(directory, 'plugins.mjs'));
    const flat = (node) =>
      node.type === 'text'
        ? node.value
        : node.type === 'inlineCode'
          ? `\`${node.value}\``
          : node.type === 'code'
            ? `<pre>${node.value}</pre>`
            : node.type === 'strong'
              ? `<b>${node.children.map(flat).join('')}</b>`
              : node.children.map(flat).join('');
    const render = (source) =>
      parseMarkdownAst(source, { plugins: markdownPlugins }).children.map(flat).join('\n');
    assert.equal(
      render('이것은 **"하던 곳으로 빨리 돌아가는 길"**입니다'),
      '이것은 <b>"하던 곳으로 빨리 돌아가는 길"</b>입니다',
    );
    assert.equal(
      render('한국어**(괄호)**와 **「인용」**을'),
      '한국어<b>(괄호)</b>와 <b>「인용」</b>을',
    );
    assert.equal(render('**굵게**는 그대로'), '<b>굵게</b>는 그대로');
    assert.equal(render('a**"b"**c'), 'a**"b"**c', 'non-CJK text keeps CommonMark');
    assert.equal(render('\\*\\*"글"\\*\\*입니다'), '**"글"**입니다', 'escaped stars stay');
    assert.equal(render('`**"코드"**입니다`'), '`**"코드"**입니다`');
    assert.equal(render('```\n**"코드"**입니다\n```'), '<pre>**"코드"**입니다</pre>');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
