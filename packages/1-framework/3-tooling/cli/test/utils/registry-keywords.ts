import type {
  LookUpRegistryKeywords,
  LookUpRegistryPeers,
  LookUpReleaseVersion,
} from '../../src/orm/registry-keywords';

/** For tests that name only listed facades, which init never looks up. */
export const noRegistryLookup: LookUpRegistryKeywords = async (packageName) => {
  throw new Error(`init looked up ${packageName} on the registry`);
};

/** For tests that never reach the printed Prisma 6 setup, which reads published manifests. */
export const noRegistryPeersLookup: LookUpRegistryPeers = async (packageName) => {
  throw new Error(`init looked up the peers of ${packageName} on the registry`);
};

/** For tests that do not check which version of the database package init installs: no version names a toolchain peer, so init installs it by name. */
export const noToolchainPeer: LookUpReleaseVersion = async () => ({ kind: 'no-toolchain-peer' });

/** The `@prisma/orm-toolchain` version tests run init from. */
export const RUNNING_TOOLCHAIN = '8.0.0-rc.29';
