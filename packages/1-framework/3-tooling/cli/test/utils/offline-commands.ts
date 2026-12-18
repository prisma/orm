import type { MountedTree } from '@prisma/cli-engine';
import { BIN_COMMANDS } from '../../src/orm/cli';
import { createInitCommand } from '../../src/orm/init';
import { emitScaffoldedContract } from '../../src/orm/init-emit';
import { importFromProject } from '../../src/orm/project-modules';
import { lookUpRegistryKeywords, lookUpRegistryPeers } from '../../src/orm/registry-keywords';
import { noToolchainPeer, RUNNING_TOOLCHAIN } from './registry-keywords';

/**
 * The production tree, with `init` told the registry cannot say which version of the database package
 * belongs to the running release, so init installs it by name and asks the network nothing more.
 */
export const OFFLINE_BIN_COMMANDS: MountedTree = {
  ...BIN_COMMANDS,
  'orm init': createInitCommand({
    emitScaffoldedContract,
    importFromProject,
    lookUpRegistryKeywords,
    lookUpRegistryPeers,
    lookUpReleaseVersion: noToolchainPeer,
    readToolchainVersion: () => RUNNING_TOOLCHAIN,
  }),
};
