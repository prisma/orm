import { execFileSync, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { availableParallelism } from 'node:os';

export function requireTool(command: string, advice: string): string {
  try {
    return execFileSync(command, ['--version'], { encoding: 'utf8' }).trim();
  } catch {
    throw new Error(`This command needs ${command}, which could not be started. ${advice}`);
  }
}

/** The cores this process may use, which in a container may not start at 0. */
export const allowedCores = readAllowedCores();

function readAllowedCores(): number[] {
  const status = existsSync('/proc/self/status') ? readFileSync('/proc/self/status', 'utf8') : '';
  const list =
    /^Cpus_allowed_list:\s*(\S+)$/m.exec(status)?.[1] ?? `0-${availableParallelism() - 1}`;
  return list.split(',').flatMap((range) => {
    const [first = 0, last = first] = range.split('-').map(Number);
    return Array.from({ length: last - first + 1 }, (_, i) => first + i);
  });
}

const canPin = spawnSync('taskset', ['--version']).status === 0;

/** The command line that runs `command` on the given cores only, where the system has `taskset`. */
export function onCores(cores: number[], command: string[]): [string, string[]] {
  const [program = '', ...args] =
    canPin && cores.length > 0 ? ['taskset', '--cpu-list', cores.join(), ...command] : command;
  return [program, args];
}

export const pinning = canPin
  ? 'each process on its own core, in a random order every round'
  : 'NOT pinned to cores, because `taskset` is missing, so expect more noise';

/** The cores for the measured programs. */
export const coreFor = (i: number): number[] => allowedCores.slice(i, i + 1);

export function requireCores(needed: number): void {
  if (allowedCores.length < needed) {
    throw new Error(
      `This comparison needs ${needed} cores and it may use ${allowedCores.length}. Compare fewer builds.`,
    );
  }
}

const MEASURING_PORT = 47467;

/** Listens on a fixed port until this process ends, because two runs would use the same cores. */
export async function requireOnlyRun(): Promise<void> {
  const server = createServer().listen(MEASURING_PORT, '127.0.0.1').unref();
  await once(server, 'listening').catch(() => {
    throw new Error(
      `Another run is measuring on this machine, or port ${MEASURING_PORT} is taken. Wait until it has finished.`,
    );
  });
}

export function shuffled<T>(items: readonly T[]): T[] {
  return items
    .map((item) => ({ item, position: Math.random() }))
    .sort((a, b) => a.position - b.position)
    .map(({ item }) => item);
}

/** Runs a command and exits, without waiting for a server or a database that may be frozen. */
export async function main(command: () => Promise<void>): Promise<void> {
  let code = 0;
  try {
    await command();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    code = 1;
  }
  for (const stream of [process.stdout, process.stderr]) {
    // The callback comes when everything before it is written, which a slow reader may delay.
    await new Promise((resolve) => stream.write('', resolve));
  }
  process.exit(code);
}
