import { spawn } from 'node:child_process';
import type { ChildProcessWithoutNullStreams, SpawnOptions } from 'node:child_process';

export function spawnGroup(
  command: string,
  commandArguments: string[],
  options: SpawnOptions,
): ChildProcessWithoutNullStreams {
  return spawn(command, commandArguments, {
    ...options,
    stdio: ['pipe', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
  });
}
function signalGroup(child: ChildProcessWithoutNullStreams, signal: NodeJS.Signals): void {
  if (!child.pid) return;
  try {
    if (process.platform === 'win32') child.kill(signal);
    else process.kill(-child.pid, signal);
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ESRCH')) throw error;
  }
}
export async function closeGroup(child: ChildProcessWithoutNullStreams): Promise<void> {
  if (!child.pid) return;
  let closed = child.exitCode !== null || child.signalCode !== null;
  const exited = new Promise<void>((resolve) => {
    if (closed) resolve();
    else {
      child.once('exit', () => {
        closed = true;
        resolve();
      });
      child.once('error', () => {
        closed = true;
        resolve();
      });
    }
  });
  signalGroup(child, 'SIGTERM');
  let deadline: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    exited,
    new Promise<void>((resolve) => {
      deadline = setTimeout(resolve, 1200);
    }),
  ]);
  if (deadline) clearTimeout(deadline);
  signalGroup(child, 'SIGKILL');
  if (!closed) {
    try {
      await Promise.race([
        exited,
        new Promise<never>((_, reject) => {
          deadline = setTimeout(
            () => reject(new Error('Provider process did not exit after termination')),
            2000,
          );
        }),
      ]);
    } finally {
      if (deadline) clearTimeout(deadline);
    }
  }
}
