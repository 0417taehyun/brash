import { build } from 'esbuild';
import { access, appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values: options } = parseArgs({
  options: {
    codex: { type: 'string' },
    claude: { type: 'string' },
    'skip-history': { type: 'boolean', default: false },
  },
});
await mkdir('dist', { recursive: true });
const folder = await mkdtemp(resolve('dist/compat-'));
const print = (line) => process.stdout.write(`${line}\n`);
try {
  await build({
    entryPoints: ['src/contracts/compatibility.ts', 'src/adapters/compatibility.ts'],
    outdir: folder,
    bundle: true,
    platform: 'node',
    format: 'esm',
    packages: 'external',
    outExtension: { '.js': '.mjs' },
  });
  await build({
    entryPoints: ['src/adapters/cli-history.ts'],
    outfile: join(folder, 'cli-history.mjs'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    packages: 'external',
  });
  const contract = await import(join(folder, 'contracts/compatibility.mjs'));
  const adapter = await import(join(folder, 'adapters/compatibility.mjs'));
  const packages = { codex: '@openai/codex', claude: '@anthropic-ai/claude-code' };
  const failures = [];
  for (const provider of ['codex', 'claude']) {
    const pinned = options[provider];
    const command = pinned
      ? {
          executable: 'npx',
          leading: ['-y', `${packages[provider]}@${pinned}`],
          timeout: 300000,
        }
      : { executable: provider, timeout: 30000 };
    const title = contract.providerTitle(provider);
    const version = pinned ?? (await adapter.cliVersion(command));
    if (!version) {
      print(`${title}: 버전을 읽지 못했습니다(설치되지 않았거나 실행되지 않음).`);
      failures.push(`${provider} 버전-미확인`);
      continue;
    }
    const names = await (provider === 'codex' ? adapter.codexNames : adapter.claudeNames)(command);
    if (!names) {
      print(`${title} ${version}: 추출 실패 (스키마·도움말에서 이름을 뽑지 못했습니다)`);
      failures.push(`${provider} ${version}`);
      continue;
    }
    const missing = contract.missingDependencies(contract.dependencies, provider, names);
    print(`${title} ${version}: 빠진 항목 ${missing.length}개`);
    for (const item of missing) print(`  - ${item.kind} ${item.name}: ${item.feature}`);
    if (missing.length) failures.push(`${provider} ${version}`);
    const snapshot = resolve('tests/fixtures/compat', `${provider}-${version}.json`);
    const exists = await access(snapshot).then(
      () => true,
      () => false,
    );
    if (!exists) {
      await mkdir(resolve('tests/fixtures/compat'), { recursive: true });
      const found = contract.dependencyNames(provider, names);
      await writeFile(
        snapshot,
        `${JSON.stringify({ provider, version, names: found }, null, 2)}\n`,
      );
      print(`  스냅숏을 만들었습니다: tests/fixtures/compat/${provider}-${version}.json`);
    }
  }
  if (!options['skip-history'] && !options.codex && !options.claude) {
    const { createHistoryReader } = await import(join(folder, 'cli-history.mjs'));
    const reader = createHistoryReader();
    try {
      for (const provider of ['claude', 'codex']) {
        const counts = new Map();
        try {
          const { sessions } = await reader.list(provider, null);
          for (const session of sessions.slice(0, 5)) {
            const { events } = await reader.evidence(provider, session.id);
            for (const event of events)
              if (event.kind === 'unknown')
                counts.set(event.label, (counts.get(event.label) ?? 0) + 1);
          }
          print(
            `${contract.providerTitle(provider)} 최근 대화 5개의 처음 보는 기록: ${
              counts.size
                ? [...counts].map(([kind, count]) => `${kind} ${count}건`).join(', ')
                : '없음'
            }`,
          );
        } catch {
          print(`${contract.providerTitle(provider)} 최근 대화를 읽지 못했습니다.`);
        }
      }
    } finally {
      await reader.close();
    }
  }
  if (process.env.GITHUB_OUTPUT)
    await appendFile(process.env.GITHUB_OUTPUT, `failures=${failures.join(',')}\n`);
  process.exitCode = failures.length ? 1 : 0;
} finally {
  await rm(folder, { recursive: true, force: true });
}
