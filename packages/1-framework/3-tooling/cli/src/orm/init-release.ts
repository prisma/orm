import { compareVersions, exactVersionOf, requirementAdmits } from './init-version-lines';

const TOOLCHAIN = '@prisma/orm-toolchain';

/**
 * The version of a package from the release of the running toolchain:
 *
 * - `found`: the newest version whose `@prisma/orm-toolchain` peer admits the running toolchain.
 * - `none-admits`: the package names the toolchain as a peer, but no version admits the running one.
 * - `unknown`: the registry could not say, or the package names no toolchain peer.
 */
export type ReleaseVersion =
  | { readonly kind: 'found'; readonly version: string }
  | { readonly kind: 'none-admits' }
  | { readonly kind: 'unknown' };

/**
 * Picks, from each published version's `peerDependencies`, the version that belongs to the release of
 * `toolchainVersion`. A package's version follows its own maturity level, so it need not equal the
 * toolchain's; its peer range on the toolchain is what ties it to a release.
 */
export function releaseVersionOf(
  published: Readonly<Record<string, Readonly<Record<string, string>>>>,
  toolchainVersion: string,
): ReleaseVersion {
  const withToolchainPeer = Object.entries(published).flatMap(([version, peers]) => {
    const range = peers[TOOLCHAIN];
    return range === undefined || exactVersionOf(version) === undefined ? [] : [{ version, range }];
  });
  if (withToolchainPeer.length === 0) return { kind: 'unknown' };
  const admitting = withToolchainPeer
    .filter(({ range }) => requirementAdmits(range, toolchainVersion) === true)
    .map(({ version }) => version)
    .sort((a, b) => compareVersions(b, a) ?? 0);
  const [newest] = admitting;
  return newest === undefined ? { kind: 'none-admits' } : { kind: 'found', version: newest };
}

/** The exact `@prisma/orm-toolchain` version a `prisma` manifest's `dependencies` pin; `undefined` when it pins none. */
export function pinnedToolchain(dependencies: unknown): string | undefined {
  if (typeof dependencies !== 'object' || dependencies === null) return undefined;
  const pinned = Reflect.get(dependencies, TOOLCHAIN);
  return typeof pinned === 'string' ? exactVersionOf(pinned) : undefined;
}
