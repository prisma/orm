import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'pathe';

const WORKSPACE_ROOT = resolve(import.meta.dirname, '../../../..');

function manifestOf(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(WORKSPACE_ROOT, path), 'utf-8'));
}

/** The engine version `@prisma/orm-toolchain` names as its exact peer. */
export function toolchainEngineVersion(): string {
  const peers = manifestOf('packages/9-public/@prisma/orm-toolchain/package.json')[
    'peerDependencies'
  ];
  const version =
    typeof peers === 'object' && peers !== null
      ? Reflect.get(peers, '@prisma/cli-engine')
      : undefined;
  if (typeof version !== 'string') {
    throw new Error('@prisma/orm-toolchain names no @prisma/cli-engine peer');
  }
  return version;
}

/**
 * Writes a stand-in for the published `prisma` package into `projectDir` and returns the
 * dependency spec that installs it. Like the published package, it depends on the engine at the
 * version the toolchain peers and exports `./config`, re-exporting `definePrismaConfig`; it has no
 * bin, since these projects run the CLI from the toolchain. The folder starts with a dot, so the
 * `tsconfig.json` init writes does not include it.
 */
export function writePrismaStandin(projectDir: string): string {
  const folder = '.prisma-standin';
  const dir = join(projectDir, folder);
  mkdirSync(dir, { recursive: true });
  const manifest = {
    name: 'prisma',
    version: manifestOf('package.json')['version'],
    type: 'module',
    exports: {
      './config': { types: './config.d.mts', import: './config.mjs' },
      './package.json': './package.json',
    },
    dependencies: { '@prisma/cli-engine': toolchainEngineVersion() },
  };
  writeFileSync(join(dir, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf-8');
  const reExport = "export { definePrismaConfig } from '@prisma/cli-engine';\n";
  writeFileSync(join(dir, 'config.mjs'), reExport, 'utf-8');
  writeFileSync(join(dir, 'config.d.mts'), reExport, 'utf-8');
  return `file:./${folder}`;
}
