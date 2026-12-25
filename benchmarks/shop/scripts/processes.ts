import { type ChildProcess, spawn } from 'node:child_process';
import { constants } from 'node:os';
import type { Readable } from 'node:stream';
import { onCores } from './tools.ts';

export interface Program {
  readonly stdout: Readable;
  /** Resolves when the program is over: to nothing after a success, and otherwise to what happened. */
  readonly ended: Promise<string | undefined>;
  /** An error that names the program and holds what it wrote to stderr. */
  failure(what: string): Error;
  stop(): void;
}

const running = new Map<ChildProcess, NodeJS.Signals>();
let watching = false;

/** Whatever ends this command, a signal or an uncaught error included, its programs end with it. */
function stopAllAtExit(): void {
  if (watching) return;
  watching = true;
  process.on('exit', () => {
    for (const [child, signal] of running) child.kill(signal);
  });
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(signal, () => process.exit(128 + constants.signals[signal]));
  }
}

interface Options {
  /** The ms after which the program is stopped. */
  readonly timeout?: number;
  /** SIGKILL, which also ends a frozen program, unless the program has to stop others itself. */
  readonly killSignal?: NodeJS.Signals;
  readonly cwd?: string;
  readonly env?: NodeJS.ProcessEnv;
}

export function start(
  name: string,
  cores: number[],
  command: string[],
  { timeout = 0, killSignal = 'SIGKILL', ...options }: Options = {},
): Program {
  stopAllAtExit();
  const [program, args] = onCores(cores, command);
  const child = spawn(program, args, { ...options, timeout, killSignal });
  running.set(child, killSignal);
  let errors = '';
  child.stderr.on('data', (data) => {
    errors += data;
  });
  const ended = new Promise<string | undefined>((resolve) => {
    child.once('error', (error) => resolve(`could not be started: ${error.message}`));
    child.once('close', (code, signal) => {
      running.delete(child);
      if (signal !== null)
        resolve(`was stopped by ${signal}${timeout > 0 ? ', maybe because it took too long' : ''}`);
      else resolve(code === 0 ? undefined : `ended with code ${code}`);
    });
  });
  return {
    stdout: child.stdout,
    ended,
    failure: (what) => new Error(`${name} ${what}\n${errors}`.trim()),
    stop: () => child.kill(killSignal),
  };
}

/** Runs a program to its end, and returns what it printed. */
export async function outputOf(
  name: string,
  cores: number[],
  command: string[],
  options: Options,
): Promise<string> {
  const program = start(name, cores, command, options);
  let output = '';
  program.stdout.on('data', (data) => {
    output += data;
  });
  const problem = await program.ended;
  if (problem !== undefined) throw program.failure(`${problem}\n${output}`);
  return output;
}

/** Runs a step of a build. Such programs start others, and stop them when they get SIGTERM. */
export async function run(command: string[], cwd: string, env = process.env): Promise<string> {
  const options = { cwd, env, timeout: 30 * 60_000, killSignal: 'SIGTERM' } as const;
  return (await outputOf(command.join(' '), [], command, options)).trim();
}
