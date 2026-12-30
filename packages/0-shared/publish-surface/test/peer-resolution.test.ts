/**
 * pnpm installs one copy of a package for each different way its peers resolve. In a workspace whose packages resolve a peer differently (two `vite` versions, or a `typanion` only some of them list), a published package gets one copy per workspace package, and the `prisma` CLI refuses to run beside a second copy of `@prisma/orm-toolchain`. TypeScript is the one optional peer every published package declares, as the supported-version policy records (ADR 222).
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { publicShells } from '../src/shells';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');

interface Manifest {
  readonly name: string;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly peerDependencies?: Readonly<Record<string, string>>;
  readonly peerDependenciesMeta?: Readonly<Record<string, { readonly optional?: boolean }>>;
}

function readManifest(path: string): Manifest {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function installedManifest(fromDir: string, name: string): Manifest {
  for (let dir = fromDir; ; dir = dirname(dir)) {
    const path = join(dir, 'node_modules', name, 'package.json');
    if (existsSync(path)) return readManifest(path);
    if (dirname(dir) === dir) throw new Error(`${name} is not installed above ${fromDir}`);
  }
}

function isOptionalPeer(manifest: Manifest, peer: string): boolean {
  return manifest.peerDependenciesMeta?.[peer]?.optional === true;
}

const shells = [...publicShells.values()].map((shell) => ({
  dir: join(repoRoot, shell.dir),
  manifest: readManifest(join(repoRoot, shell.dir, 'package.json')),
}));

describe('published peers', () => {
  it('include no optional peer but TypeScript', () => {
    const optionalPeers = shells.flatMap(({ manifest }) =>
      Object.keys(manifest.peerDependencies ?? {})
        .filter((peer) => peer !== 'typescript' && isOptionalPeer(manifest, peer))
        .map((peer) => `${manifest.name} -> ${peer}`),
    );

    expect(optionalPeers).toEqual([]);
  });

  it('include no vite peer', () => {
    const vitePeers = shells
      .filter(({ manifest }) => Object.hasOwn(manifest.peerDependencies ?? {}, 'vite'))
      .map(({ manifest }) => manifest.name);

    expect(vitePeers).toEqual([]);
  });

  it('cover the required peers of each dependency, so the dependency resolves the same everywhere', () => {
    const unprovided = shells.flatMap(({ dir, manifest }) => {
      const provided = new Set([
        ...Object.keys(manifest.dependencies ?? {}),
        ...Object.keys(manifest.peerDependencies ?? {}),
      ]);
      return Object.keys(manifest.dependencies ?? {}).flatMap((dependency) => {
        const installed = installedManifest(dir, dependency);
        return Object.keys(installed.peerDependencies ?? {})
          .filter((peer) => !isOptionalPeer(installed, peer) && !provided.has(peer))
          .map((peer) => `${manifest.name} -> ${dependency} -> ${peer}`);
      });
    });

    expect(unprovided).toEqual([]);
  });
});
