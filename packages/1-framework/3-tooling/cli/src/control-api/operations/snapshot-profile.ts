import {
  contractSnapshotDir,
  hasContractSnapshot,
  readContractSnapshotJson,
  readContractSnapshotJsonTolerant,
  type SnapshotContentVerifier,
  writeContractSnapshot,
} from '@internal/migration-tools/contract-snapshot-store';
import { MigrationToolsError } from '@internal/migration-tools/errors';
import { type } from 'arktype';
import type { RewrittenSnapshot, SnapshotLeftAlone } from '../types';
import { reasonOf } from './caught-errors';

const ContractProfile = type({
  target: 'string',
  requiredCapabilities: 'string[]',
  profileHash: 'string',
});

type ContractProfile = typeof ContractProfile.infer;

/** What `contract emit` did with the snapshot under the emitted storage hash, when there is one whose profile it did not find already up to date. */
export type SnapshotProfileOutcome =
  | { readonly kind: 'rewritten'; readonly snapshot: RewrittenSnapshot }
  | { readonly kind: 'left-alone'; readonly snapshot: SnapshotLeftAlone };

/** The type's contract as `renderContractDts` gives it, or why it could not. */
export type RenderedContractDts =
  | { readonly ok: true; readonly contractDts: string }
  | { readonly ok: false; readonly reason: string };

/**
 * Gives the snapshot under the emitted storage hash the emitted required capabilities and profile hash when it holds others, as after a release changes a target's required capabilities: `db migrate --to <ref>` signs with the snapshot's profile. The snapshot is written again through the store, with its `contract.d.ts` rendered from its updated `contract.json`. A snapshot that cannot be read, fails the content check, is for another target, has no profile, or that `renderContractDts` cannot render is left alone, and returned with the reason. A missing snapshot, or one that already has the emitted profile, gives undefined.
 */
export async function giveSnapshotTheEmittedProfile(inputs: {
  readonly migrationsDir: string;
  readonly storageHash: string;
  readonly emittedContractJson: string;
  readonly verifySnapshotContent: SnapshotContentVerifier | undefined;
  readonly renderContractDts: (contractJson: unknown) => Promise<RenderedContractDts>;
}): Promise<SnapshotProfileOutcome | undefined> {
  const { migrationsDir, storageHash } = inputs;
  const dir = contractSnapshotDir(migrationsDir, storageHash);
  const leftAlone = (reason: string): SnapshotProfileOutcome => ({
    kind: 'left-alone',
    snapshot: { dir, reason },
  });
  const stored = await readContractSnapshotJsonTolerant(
    migrationsDir,
    storageHash,
    inputs.verifySnapshotContent,
  );
  if (stored === undefined) {
    if (!(await hasContractSnapshot(migrationsDir, storageHash))) return undefined;
    const reason = await unreadableReason(inputs);
    return reason === undefined ? undefined : leftAlone(reason);
  }

  const emitted = ContractProfile.assert(JSON.parse(inputs.emittedContractJson));
  const snapshot = ContractProfile(stored);
  if (snapshot instanceof type.errors) {
    return leftAlone(
      `It has no list of required capabilities or no profile hash: ${snapshot.summary.split('\n').join('; ')}`,
    );
  }
  if (snapshot.target !== emitted.target) {
    return leftAlone(
      `It is a contract for the target "${snapshot.target}", and the emitted contract is for "${emitted.target}".`,
    );
  }
  if (sameProfile(snapshot, emitted)) return undefined;

  const contractJson = {
    ...snapshot,
    requiredCapabilities: emitted.requiredCapabilities,
    profileHash: emitted.profileHash,
  };
  const rendered = await inputs.renderContractDts(contractJson);
  if (!rendered.ok) return leftAlone(`It fails validation: ${rendered.reason}`);

  await writeContractSnapshot(
    migrationsDir,
    storageHash,
    { contractJson, contractDts: rendered.contractDts },
    { whenPresent: 'replace' },
  );
  return {
    kind: 'rewritten',
    snapshot: {
      dir,
      previousProfileHash: snapshot.profileHash,
      profileHash: emitted.profileHash,
    },
  };
}

/** Why the strict read refuses a snapshot the tolerant read gave nothing for, or undefined when it reads it after all. */
async function unreadableReason(inputs: {
  readonly migrationsDir: string;
  readonly storageHash: string;
  readonly verifySnapshotContent: SnapshotContentVerifier | undefined;
}): Promise<string | undefined> {
  try {
    await readContractSnapshotJson(
      inputs.migrationsDir,
      inputs.storageHash,
      inputs.verifySnapshotContent,
    );
    return undefined;
  } catch (error) {
    if (
      MigrationToolsError.is(error) &&
      error.code === 'MIGRATION.CONTRACT_SNAPSHOT_CONTENT_MISMATCH'
    ) {
      return `Its content fails the hash check: ${error.why}`;
    }
    return `It cannot be read: ${reasonOf(error)}`;
  }
}

function sameProfile(a: ContractProfile, b: ContractProfile): boolean {
  return (
    a.profileHash === b.profileHash &&
    a.requiredCapabilities.length === b.requiredCapabilities.length &&
    a.requiredCapabilities.every((key, index) => key === b.requiredCapabilities[index])
  );
}
