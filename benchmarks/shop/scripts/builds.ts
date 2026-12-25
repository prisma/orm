import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import {
  supplyChainSettings,
  thirdPartyVersions,
} from '../../../scripts/public-api/compat-install.mjs';
import { run } from './processes.ts';
import { requireTool } from './tools.ts';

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

export const readManifest = (folder: string) =>
  JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));
const sourceOf = (name: string) => join(repository, 'packages/9-public/@prisma', name);
const folderOf = (name: string) => join(shop, '.builds', name);

/**
 * Prepares the named builds of Prisma 8. `release` is the last published release, `tree` is the
 * working tree, built now, and any other name is a build that `pnpm keep <name>` kept.
 */
export async function prepareBuilds(names: string[]): Promise<Build[]> {
  requireTool('pnpm', 'Install it as the repository asks: corepack enable pnpm.');
  const builds: Build[] = [];
  for (const name of names) {
    if (name === 'release') await installRelease();
    else if (name === 'tree') await buildTree(name);
    else requireKept(name);
    const folder = folderOf(name);
    await addApps(folder);
    builds.push({ name, folder, version: readFileSync(join(folder, 'version'), 'utf8') });
  }
  return builds;
}

/** Builds the working tree as users would install it, and keeps the result under `name`. */
export async function buildTree(name: string): Promise<void> {
  if (!existsSync(join(repository, 'node_modules'))) {
    throw new Error(`Run pnpm install in ${repository} first.`);
  }
  console.error(`Building the working tree as "${name}"`);
  const filters = PACKAGES.map((packageName) => `--filter=@prisma/${packageName}`);
  await run(['pnpm', 'turbo', 'run', 'build', ...filters, '--output-logs=errors-only'], repository);

  rmSync(folderOf(name), { recursive: true, force: true });
  mkdirSync(join(folderOf(name), 'packages'), { recursive: true });
  for (const packageName of PACKAGES) {
    await run(['pnpm', 'pack', '--out', tarballOf(name, packageName)], sourceOf(packageName));
  }
  await install(
    name,
    tarballsOf(name),
    await run(['git', 'describe', '--always', '--dirty'], repository),
  );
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
  if (!isWritten(join(folder, 'package.json'), manifestFor(tarballsOf(name)))) {
    throw new Error(
      `The build "${name}" was made from another list of our packages than today's. Delete ${folder} and keep the build again.`,
    );
  }
}

async function installRelease(): Promise<void> {
  const versions = packageMap((name) => readManifest(sourceOf(name)).version);
  const folder = folderOf('release');
  if (
    existsSync(join(folder, 'version')) &&
    isWritten(join(folder, 'package.json'), manifestFor(versions)) &&
    isWritten(join(folder, 'pnpm-workspace.yaml'), workspaceFor(versions))
  ) {
    return;
  }
  const { version } = readManifest(sourceOf('orm-postgres'));
  console.error(`Installing Prisma ${version}`);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  await install('release', versions, version);
}

const packageMap = (specifierOf: (name: string) => string): Record<string, string> =>
  Object.fromEntries(PACKAGES.map((name) => [`@prisma/${name}`, specifierOf(name)]));
const tarballOf = (build: string, name: string) => join(folderOf(build), 'packages', `${name}.tgz`);
const tarballsOf = (build: string) => packageMap((name) => `file:${tarballOf(build, name)}`);

const manifestFor = (packages: Record<string, string>) => ({
  private: true,
  type: 'module',
  packageManager: readManifest(shop).packageManager,
  dependencies: packages,
});

/** The third-party packages our packages in `folderOf` have, directly or not, with their versions. */
const thirdPartyOf = (folderOf: (name: string) => string): Record<string, string> =>
  thirdPartyVersions(PACKAGES.map(folderOf), new Set(PACKAGES.map((name) => `@prisma/${name}`)))
    .versions;

/**
 * The settings of a build's install. Third-party packages get the versions that the repository has,
 * so that builds differ only in our code. Without the repository's install, which only a run
 * without the working tree can do without, they get the newest that fit.
 */
function workspaceFor(packages: Record<string, string>) {
  const isRepositoryInstalled = existsSync(join(repository, 'node_modules'));
  return {
    ...supplyChainSettings(readFileSync(join(repository, 'pnpm-workspace.yaml'), 'utf8')),
    overrides: {
      ...(isRepositoryInstalled && thirdPartyOf(sourceOf)),
      ...packages,
      pg: readManifest(shop).dependencies.pg,
    },
    shamefullyHoist: true,
  };
}

/** Lists the third-party packages of which the builds have different versions. */
export function differingDependencies(builds: Build[]): string {
  const versions = builds.map(({ folder }) =>
    thirdPartyOf((name) => join(folder, 'node_modules/@prisma', name)),
  );
  const names = new Set(versions.flatMap((each) => Object.keys(each)));
  const differing = [...names].flatMap((name) => {
    const found = versions.map((each) => each[name] ?? 'none');
    return new Set(found).size > 1 ? [`${name} ${found.join(' / ')}`] : [];
  });
  return differing.length > 0 ? differing.join(', ') : 'none';
}

async function install(
  name: string,
  packages: Record<string, string>,
  version: string,
): Promise<void> {
  const folder = folderOf(name);
  writeJson(join(folder, 'package.json'), manifestFor(packages));
  // JSON is YAML.
  writeJson(join(folder, 'pnpm-workspace.yaml'), workspaceFor(packages));
  writeJson(join(folder, 'tsconfig.json'), { extends: '../../tsconfig.json', include: ['apps'] });
  await run(['pnpm', 'install', '--ignore-scripts', '--prefer-offline'], folder);
  const unlisted = readdirSync(join(folder, 'node_modules/@prisma')).filter(
    (found) => found.startsWith('orm-') && !PACKAGES.includes(found),
  );
  if (unlisted.length > 0) {
    throw new Error(
      `${unlisted.join()} came from the registry, not from this build. Add it to PACKAGES in scripts/builds.ts.`,
    );
  }
  writeFileSync(join(folder, 'version'), version);
}

/** Every build runs today's apps, on contracts that it emitted itself. */
async function addApps(folder: string): Promise<void> {
  const apps = join(folder, 'apps');
  rmSync(apps, { recursive: true, force: true });
  cpSync(join(shop, 'apps'), apps, {
    recursive: true,
    filter: (path) => !/apps\/(pg|prisma7)/.test(path.slice(shop.length)),
  });
  for (const config of ['shop.config.ts', 'article.config.ts']) {
    const emit = "import { runOrmBin } from '@prisma/orm-toolchain/cli'; await runOrmBin();";
    writeFileSync(join(folder, 'prisma.mjs'), emit);
    await run(['node', 'prisma.mjs', 'contract', 'emit', '--config', `apps/${config}`], folder, {
      ...process.env,
      PRISMA_DISABLE_TELEMETRY: '1',
    });
  }
}

const asJson = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
const writeJson = (file: string, value: unknown) => writeFileSync(file, asJson(value));
const isWritten = (file: string, value: unknown) => readFileSync(file, 'utf8') === asJson(value);
