import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compareVersions, exactVersionOf, requirementAdmits } from './init-version-lines';

export const TOOLCHAIN_PACKAGE = '@prisma/orm-toolchain';

/**
 * Which published version of a package belongs to the release of the running toolchain:
 *
 * - `found`: the newest version whose `@prisma/orm-toolchain` peer admits the running toolchain.
 * - `none-admits`: the package names the toolchain as a peer, but no version admits the running one;
 *   `newest` is its newest version and the toolchain range that version names.
 * - `no-toolchain-peer`: no version names the toolchain as a peer, so no version is tied to a release.
 */
export type ReleaseMatch =
  | { readonly kind: 'found'; readonly version: string }
  | {
      readonly kind: 'none-admits';
      readonly newest: { readonly version: string; readonly toolchainRange: string };
    }
  | { readonly kind: 'no-toolchain-peer' };

/** A {@link ReleaseMatch} with the registry it was read from, or why the registry could not tell. */
export type ReleaseVersion =
  | Exclude<ReleaseMatch, { readonly kind: 'none-admits' }>
  | (Extract<ReleaseMatch, { readonly kind: 'none-admits' }> & { readonly registry: string })
  | { readonly kind: 'unread'; readonly registry: string; readonly cause: string };

/**
 * Picks, from each published version's `peerDependencies`, the version that belongs to the release of
 * `toolchainVersion`. A package's version follows its own maturity level, so it need not equal the
 * toolchain's; its peer range on the toolchain is what ties it to a release.
 */
export function releaseVersionOf(
  published: Readonly<Record<string, Readonly<Record<string, string>>>>,
  toolchainVersion: string,
): ReleaseMatch {
  const withToolchainPeer = Object.entries(published)
    .flatMap(([version, peers]) => {
      const toolchainRange = peers[TOOLCHAIN_PACKAGE];
      return toolchainRange === undefined || exactVersionOf(version) === undefined
        ? []
        : [{ version, toolchainRange }];
    })
    .sort((a, b) => compareVersions(b.version, a.version) ?? 0);
  const [newest] = withToolchainPeer;
  if (newest === undefined) return { kind: 'no-toolchain-peer' };
  const admitting = withToolchainPeer.find(
    ({ toolchainRange }) => requirementAdmits(toolchainRange, toolchainVersion) === true,
  );
  return admitting === undefined
    ? { kind: 'none-admits', newest }
    : { kind: 'found', version: admitting.version };
}

/**
 * The version of the `@prisma/orm-toolchain` this code runs from, read from that package's own
 * manifest, which publishing stamps before the build; `undefined` when the code runs from anywhere
 * else, such as this repository's own bin.
 */
export function readRunningToolchainVersion(): string | undefined {
  try {
    const manifest: unknown = JSON.parse(
      readFileSync(fileURLToPath(import.meta.resolve('#toolchain-manifest')), 'utf-8'),
    );
    if (typeof manifest !== 'object' || manifest === null) return undefined;
    const name = Reflect.get(manifest, 'name');
    const version = Reflect.get(manifest, 'version');
    return name === TOOLCHAIN_PACKAGE && typeof version === 'string'
      ? exactVersionOf(version)
      : undefined;
  } catch {
    return undefined;
  }
}
