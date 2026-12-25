import { parseArgs } from 'node:util';
import { READS, WRITES } from './requests.ts';

export interface Options {
  readonly builds: string[];
  readonly rounds: number;
  readonly requests: string[];
}

/** `[--rounds 6] [build...]`, and `[--requests customer,signup]` where the command takes it. */
export function readOptions(takesRequests: boolean): Options {
  const all = [...READS, ...WRITES];
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      rounds: { type: 'string', default: '6' },
      requests: { type: 'string' },
    },
  });
  const rounds = Number(values.rounds);
  if (!(Number.isInteger(rounds) && rounds > 0)) throw new Error('--rounds takes a number above 0');
  if (values.requests !== undefined && !takesRequests) {
    throw new Error('This command measures all its cases, so it takes no --requests');
  }
  const chosen = values.requests?.split(',') ?? all;
  const unknown = chosen.filter((request) => !all.includes(request));
  if (unknown.length > 0) {
    throw new Error(`No such request: ${unknown.join()}. Choose from ${all.join()}`);
  }
  const builds = positionals.length > 0 ? positionals : ['release', 'tree'];
  if (new Set(builds).size < builds.length) {
    throw new Error('Name each build once: the first one is measured twice anyway');
  }
  // Reads come first, so that they see the rows as they were.
  return { builds, rounds, requests: all.filter((request) => chosen.includes(request)) };
}
