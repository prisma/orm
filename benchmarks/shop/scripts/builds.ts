import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { supplyChainSettings } from '../../../scripts/public-api/compat-install.mjs';
import { requireTool, run } from './tools.ts';

export interface Build {
  readonly name: string;
  readonly folder: string;
  readonly version: string;
}

export const shop = resolve(import.meta.dirname, '..');
const repository = resolve(shop, '../..');
const PACKAGES = [
  'orm-framework',
  'orm-toolchain',
  'orm-family-sql',
  'orm-target-postgres',
  'orm-postgres',
  'orm-extension-middleware-cache',
  'orm-family-mongo',
  'orm-target-mongo',
  'orm-mongo',
];

const readManifest = (folder: string) =>
  JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));
const sourceOf = (name: string) => join(repository, 'packages/9-public/@prisma', name);
const folderOf = (name: string) => join(shop, '.builds', name);

/**
 * Prepares the named builds of Prisma 8. `release` is the last published release, `tree` is the
 * working tree, built now, and any other name is a build that `pnpm keep <name>` kept.
 */
export function prepareBuilds(names: string[]): Build[] {
  requireTool('pnpm', 'Install it as the repository asks: corepack enable pnpm.');
  return names.map((name) => {
    if (name === 'release') installRelease();
    else if (name === 'tree') buildTree(name);
    else requireKept(name);
    const folder = folderOf(name);
    addApps(folder);
    return { name, folder, version: readFileSync(join(folder, 'version'), 'utf8') };
  });
}

/** Builds the working tree as users would install it, and keeps the result under `name`. */
export function buildTree(name: string): void {
  if (!existsSync(join(repository, 'node_modules'))) {
    throw new Error(`Run pnpm install in ${repository} first.`);
  }
  console.error(`Building the working tree as "${name}"`);
  const filters = PACKAGES.map((packageName) => `--filter=@prisma/${packageName}`);
  run('pnpm', ['turbo', 'run', 'build', ...filters, '--output-logs=errors-only'], repository);

  rmSync(folderOf(name), { recursive: true, force: true });
  mkdirSync(join(folderOf(name), 'packages'), { recursive: true });
  for (const packageName of PACKAGES) {
    run('pnpm', ['pack', '--out', tarballOf(name, packageName)], sourceOf(packageName));
  }
  install(name, tarballsOf(name), run('git', ['describe', '--always', '--dirty'], repository));
}

/** Refuses to replace a build, because it may be the one that later changes are compared with. */
export function requireNotKept(name: string): void {
  if (existsSync(join(folderOf(name), 'version'))) {
    throw new Error(`There is a build "${name}" already. To replace it, delete ${folderOf(name)}`);
  }
}

function requireKept(name: string): void {
  const folder = folderOf(name);
  if (!existsSync(join(folder, 'version'))) {
    throw new Error(`There is no build "${name}". Make one with: pnpm keep ${name}`);
  }
  if (!isInstalled(name, tarballsOf(name))) {
    throw new Error(
      `The build "${name}" was installed with other dependencies than today's, such as another pg. Delete ${folder} and keep the build again.`,
    );
  }
}

function installRelease(): void {
  const versions = packageMap((name) => readManifest(sourceOf(name)).version);
  if (isInstalled('release', versions)) return;
  const { version } = readManifest(sourceOf('orm-postgres'));
  console.error(`Installing Prisma ${version}`);
  rmSync(folderOf('release'), { recursive: true, force: true });
  mkdirSync(folderOf('release'), { recursive: true });
  install('release', versions, version);
}

const packageMap = (specifierOf: (name: string) => string): Record<string, string> =>
  Object.fromEntries(PACKAGES.map((name) => [`@prisma/${name}`, specifierOf(name)]));
const tarballOf = (build: string, name: string) => join(folderOf(build), 'packages', `${name}.tgz`);
const tarballsOf = (build: string) => packageMap((name) => `file:${tarballOf(build, name)}`);

function manifestFor(packages: Record<string, string>) {
  const { packageManager, dependencies } = readManifest(shop);
  return {
    private: true,
    type: 'module',
    packageManager,
    dependencies: { ...packages, mongodb: '7.4.0', pg: dependencies.pg },
  };
}

/** Whether the build was installed completely, with exactly the dependencies it would get now. */
function isInstalled(name: string, packages: Record<string, string>): boolean {
  const folder = folderOf(name);
  return (
    existsSync(join(folder, 'version')) &&
    isDeepStrictEqual(readManifest(folder), manifestFor(packages))
  );
}

function install(name: string, packages: Record<string, string>, version: string): void {
  const folder = folderOf(name);
  writeJson(join(folder, 'package.json'), manifestFor(packages));
  // JSON is YAML. The overrides make our packages find each other in the same build.
  writeJson(join(folder, 'pnpm-workspace.yaml'), {
    ...supplyChainSettings(readFileSync(join(repository, 'pnpm-workspace.yaml'), 'utf8')),
    overrides: packages,
    shamefullyHoist: true,
  });
  writeJson(join(folder, 'tsconfig.json'), { extends: '../../tsconfig.json', include: ['apps'] });
  run('pnpm', ['install', '--ignore-scripts', '--prefer-offline'], folder);
  writeFileSync(join(folder, 'version'), version);
}

/** Every build runs today's apps, on contracts that it emitted itself. */
function addApps(folder: string): void {
  const apps = join(folder, 'apps');
  rmSync(apps, { recursive: true, force: true });
  cpSync(join(shop, 'apps'), apps, {
    recursive: true,
    filter: (path) => !/apps\/(pg|prisma7)/.test(path.slice(shop.length)),
  });
  for (const config of ['shop.config.ts', 'article.config.ts']) {
    const emit = "import { runOrmBin } from '@prisma/orm-toolchain/cli'; await runOrmBin();";
    writeFileSync(join(folder, 'prisma.mjs'), emit);
    run('node', ['prisma.mjs', 'contract', 'emit', '--config', `apps/${config}`], folder, {
      ...process.env,
      PRISMA_DISABLE_TELEMETRY: '1',
    });
  }
}

const writeJson = (file: string, value: unknown) =>
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
