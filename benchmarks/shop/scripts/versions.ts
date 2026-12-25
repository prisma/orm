import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Build, shop } from './builds.ts';
import { onCores, run } from './tools.ts';

/** One column of the comparison: a client, and how to start its app. */
export interface Version {
  readonly name: string;
  readonly version: string;
  readonly folder: string;
  readonly app: string;
}

const dependencyVersion = (name: string) =>
  JSON.parse(readFileSync(join(shop, 'package.json'), 'utf8')).dependencies[name];

export function references(): Version[] {
  if (!existsSync(join(shop, 'node_modules')))
    throw new Error(`Run pnpm install in ${shop} first.`);
  if (!existsSync(join(shop, 'apps/prisma7-client'))) {
    run('pnpm', ['prisma', 'generate', '--schema', 'apps/prisma7.prisma'], shop);
  }
  return [
    { name: 'pg', version: dependencyVersion('pg'), folder: shop, app: 'pg.ts' },
    {
      name: 'prisma7',
      version: dependencyVersion('@prisma/client'),
      folder: shop,
      app: 'prisma7.ts',
    },
  ];
}

/** The builds in the order given, with the first one twice, so that the report shows the noise. */
export function withCopy<T extends { readonly name: string }>(builds: T[]): T[] {
  return builds.flatMap((build, i) =>
    i === 0 ? [build, { ...build, name: `${build.name} (copy)` }] : [build],
  );
}

export const prisma8 = (build: Build): Version => ({ ...build, app: 'prisma8.ts' });

export interface Server {
  readonly url: string;
  get(path: string): Promise<unknown>;
  stop(): void;
}

export async function startServer(
  { name, folder, app }: Version,
  cores: number[],
): Promise<Server> {
  const [command, args] = onCores(cores, [process.execPath, join(folder, 'apps', app)]);
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let errors = '';
  child.stderr.on('data', (data) => {
    errors += data;
  });
  const port = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', () => reject(new Error(`${name} did not start:\n${errors}`)));
    child.stdout.once('data', (data) => resolve(String(data).trim()));
  });
  const url = `http://127.0.0.1:${port}`;
  return {
    url,
    async get(path) {
      const response = await fetch(`${url}/${path}`);
      if (!response.ok) throw new Error(`${name} failed on ${path}:\n${errors}`);
      return response.json();
    },
    stop: () => child.kill(),
  };
}
