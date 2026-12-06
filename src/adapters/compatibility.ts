import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  claudeHelpFlags,
  codexSchemaNames,
  dependencies,
  missingDependencies,
  parseCodexCompatibility,
} from '../contracts/compatibility.js';
import type { CodexCompatibility, NameSets } from '../contracts/compatibility.js';
import { isRecord } from '../contracts/desktop.js';

const execute = promisify(execFile);
const timeLimit = 5000;
export type CliCommand = { executable: string; leading?: string[]; timeout?: number };
const run = ({ executable, leading = [], timeout = timeLimit }: CliCommand, rest: string[]) =>
  execute(executable, [...leading, ...rest], {
    timeout,
    killSignal: 'SIGKILL',
    maxBuffer: 4 * 1024 * 1024,
  });

export async function cliVersion(command: CliCommand): Promise<string | null> {
  try {
    const { stdout } = await run(command, ['--version']);
    return /\d+\.\d+\.\d+[\w.-]*/.exec(stdout)?.[0] ?? null;
  } catch {
    return null;
  }
}

export async function codexNames(command: CliCommand): Promise<NameSets | null> {
  const folder = await mkdtemp(join(tmpdir(), 'brash-codex-schema-'));
  try {
    await run(command, ['app-server', 'generate-json-schema', '--experimental', '--out', folder]);
    const read = async (name: string): Promise<unknown> =>
      JSON.parse(await readFile(join(folder, name), 'utf8'));
    return codexSchemaNames({
      clientRequest: await read('ClientRequest.json'),
      clientNotification: await read('ClientNotification.json'),
      serverNotification: await read('ServerNotification.json'),
      serverRequest: await read('ServerRequest.json'),
      protocol: await read('codex_app_server_protocol.v2.schemas.json'),
    });
  } catch {
    return null;
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

export async function claudeNames(command: CliCommand): Promise<NameSets | null> {
  try {
    const { stdout } = await run(command, ['--help']);
    const flags = claudeHelpFlags(stdout);
    return flags.length ? { flag: flags } : null;
  } catch {
    return null;
  }
}

const featuresOf = (names: readonly string[]) =>
  names.map(
    (name) =>
      dependencies.find((item) => item.provider === 'codex' && item.name === name)?.feature ?? name,
  );

export async function checkCodexCompatibility(
  executable: string,
  folder: string,
): Promise<CodexCompatibility | null> {
  const version = await cliVersion({ executable });
  if (!version) return null;
  const file = join(folder, 'compat.json');
  const compatibility = (missing: readonly string[]) =>
    parseCodexCompatibility({ version, missing: featuresOf(missing) });
  try {
    const saved: unknown = JSON.parse(await readFile(file, 'utf8'));
    if (
      isRecord(saved) &&
      saved.provider === 'codex' &&
      saved.version === version &&
      typeof saved.checkedAt === 'string'
    )
      return compatibility(parseCodexCompatibility(saved).missing);
  } catch {
    await rm(file, { force: true });
  }
  const names = await codexNames({ executable });
  if (!names) return null;
  const missing = missingDependencies(dependencies, 'codex', names).map((item) => item.name);
  await writeFile(
    file,
    JSON.stringify({ provider: 'codex', version, missing, checkedAt: new Date().toISOString() }),
    { mode: 0o600 },
  ).catch(() => {});
  return compatibility(missing);
}
