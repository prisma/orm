import { execFileSync, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { availableParallelism } from 'node:os';

export function run(command: string, args: string[], cwd: string, env = process.env): string {
  const result = spawnSync(command, args, { cwd, env, encoding: 'utf8', maxBuffer: 2 ** 28 });
  if (result.error) throw new Error(`Could not start ${command}: ${result.error.message}`);
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed:\n${result.stdout}\n${result.stderr}`);
  }
  return result.stdout.trim();
}

export function requireTool(command: string, advice: string): string {
  try {
    return execFileSync(command, ['--version'], { encoding: 'utf8' }).trim();
  } catch {
    throw new Error(`This command needs ${command}, which could not be started. ${advice}`);
  }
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

export function requireCores(needed: number): void {
  if (availableParallelism() < needed) {
    throw new Error(
      `This comparison needs ${needed} cores and the machine has ${availableParallelism()}. Compare fewer builds.`,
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

export async function main(command: () => Promise<void>): Promise<void> {
  try {
    await command();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
