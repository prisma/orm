import {
  contractSnapshotDir,
  readContractSnapshotJsonTolerant,
  type SnapshotContentVerifier,
  writeContractSnapshot,
} from '@internal/migration-tools/contract-snapshot-store';
import { type } from 'arktype';
import type { RewrittenSnapshot } from '../types';

const ContractProfile = type({
  target: 'string',
  requiredCapabilities: 'string[]',
  profileHash: 'string',
});

type ContractProfile = typeof ContractProfile.infer;

/**
 * Gives the snapshot under the emitted storage hash the emitted required capabilities and profile hash when it holds others, as after a release changes a target's required capabilities: `db migrate --to <ref>` signs with the snapshot's profile. The snapshot is written again through the store, with its `contract.d.ts` rendered from its updated `contract.json`. A snapshot that is missing, unreadable, of another shape, for another target, or whose content does not give its storage hash is left alone, and so is one `renderContractDts` cannot render.
 */
export async function giveSnapshotTheEmittedProfile(inputs: {
  readonly migrationsDir: string;
  readonly storageHash: string;
  readonly emittedContractJson: string;
  readonly verifySnapshotContent: SnapshotContentVerifier | undefined;
  readonly renderContractDts: (contractJson: unknown) => Promise<string | undefined>;
}): Promise<RewrittenSnapshot | undefined> {
  const { migrationsDir, storageHash } = inputs;
  const stored = await readContractSnapshotJsonTolerant(
    migrationsDir,
    storageHash,
    inputs.verifySnapshotContent,
  );
  if (stored === undefined) return undefined;

  const emitted = ContractProfile.assert(JSON.parse(inputs.emittedContractJson));
  const snapshot = ContractProfile(stored);
  if (
    snapshot instanceof type.errors ||
    snapshot.target !== emitted.target ||
    sameProfile(snapshot, emitted)
  ) {
    return undefined;
  }

  const contractJson = {
    ...snapshot,
    requiredCapabilities: emitted.requiredCapabilities,
    profileHash: emitted.profileHash,
  };
  const contractDts = await inputs.renderContractDts(contractJson);
  if (contractDts === undefined) return undefined;

  await writeContractSnapshot(
    migrationsDir,
    storageHash,
    { contractJson, contractDts },
    { whenPresent: 'replace' },
  );
  return {
    dir: contractSnapshotDir(migrationsDir, storageHash),
    previousProfileHash: snapshot.profileHash,
    profileHash: emitted.profileHash,
  };
}

function sameProfile(a: ContractProfile, b: ContractProfile): boolean {
  return (
    a.profileHash === b.profileHash &&
    a.requiredCapabilities.length === b.requiredCapabilities.length &&
    a.requiredCapabilities.every((key, index) => key === b.requiredCapabilities[index])
  );
}
