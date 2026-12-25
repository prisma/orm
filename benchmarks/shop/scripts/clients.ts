import { once } from 'node:events';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { type Build, readManifest, shop } from './builds.ts';
import { run, start } from './processes.ts';

const START_TIMEOUT_MS = 30_000;
export const REQUEST_TIMEOUT_MS = 10_000;

/** One column of the comparison, and how to start its app. */
export interface Client {
  readonly name: string;
  readonly version: string;
  readonly folder: string;
  readonly app: string;
}

/** `pg` and Prisma 7, whose client this generates. */
export async function prepareReferences(): Promise<Client[]> {
  await run(['pnpm', 'prisma', 'generate', '--schema', 'apps/prisma7.prisma'], shop);
  const { dependencies } = readManifest(shop);
  return [
    { name: 'pg', version: dependencies.pg, folder: shop, app: 'pg.ts' },
    {
      name: 'prisma7',
      version: dependencies['@prisma/client'],
      folder: shop,
      app: 'prisma7.ts',
    },
  ];
}

export const copyOf = (name: string): string => `${name} (copy)`;

/** The builds in the order given, with the first one twice, so that the report shows the noise. */
export function withCopy<T extends { readonly name: string }>(builds: T[]): T[] {
  return builds.flatMap((build, i) =>
    i === 0 ? [build, { ...build, name: copyOf(build.name) }] : [build],
  );
}

export const prisma8 = (build: Build): Client => ({ ...build, app: 'prisma8.ts' });

export interface Server {
  readonly name: string;
  readonly url: string;
  get(path: string): Promise<unknown>;
  failure(what: string): Error;
  stop(): void;
}

export async function startServer({ name, folder, app }: Client, cores: number[]): Promise<Server> {
  const { stdout, ended, failure, stop } = start(name, cores, [
    process.execPath,
    join(folder, 'apps', app),
  ]);
  const port = await Promise.race([
    once(stdout, 'data').then(String),
    ended.then((how) => Promise.reject(failure(`did not start: it ${how ?? 'ended'}`))),
    setTimeout(START_TIMEOUT_MS, undefined, { ref: false }).then(() =>
      Promise.reject(failure('did not start in time')),
    ),
  ]);
  const url = `http://127.0.0.1:${port.trim()}`;
  return {
    name,
    url,
    failure,
    stop,
    async get(path) {
      const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
      const response = await fetch(`${url}/${path}`, { signal }).catch((error) => {
        throw failure(`did not answer ${path}: ${error.message}`);
      });
      if (!response.ok) throw failure(`failed on ${path}: ${await response.text()}`);
      return response.json();
    },
  };
}
