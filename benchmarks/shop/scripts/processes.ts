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

const running = new Set<ChildProcess>();
let watching = false;

/** Whatever ends this command, a signal or an uncaught error included, its programs end with it. */
function stopAllAtExit(): void {
  if (watching) return;
  watching = true;
  process.on('exit', () => {
    for (const child of running) child.kill();
  });
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(signal, () => process.exit(128 + constants.signals[signal]));
  }
}

/** Starts a program, which is stopped after `timeout` ms when that is given. */
export function start(name: string, cores: number[], command: string[], timeout = 0): Program {
  stopAllAtExit();
  const [program, args] = onCores(cores, command);
  const child = spawn(program, args, { timeout });
  running.add(child);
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
    stop: () => child.kill(),
  };
}

/** Runs a program to its end, and returns what it printed. */
export async function outputOf(
  name: string,
  cores: number[],
  command: string[],
  timeout: number,
): Promise<string> {
  const program = start(name, cores, command, timeout);
  let output = '';
  program.stdout.on('data', (data) => {
    output += data;
  });
  const problem = await program.ended;
  if (problem !== undefined) throw program.failure(problem);
  return output;
}
