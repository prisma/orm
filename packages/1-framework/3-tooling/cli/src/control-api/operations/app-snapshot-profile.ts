import { readFile } from 'node:fs/promises';
import {
  contractSnapshotDir,
  hasContractSnapshot,
  readContractSnapshotJson,
  singleLineDeclarations,
  writeContractSnapshot,
} from '@internal/migration-tools/contract-snapshot-store';
import { type } from 'arktype';
import { join } from 'pathe';

const ContractProfile = type({
  target: 'string',
  requiredCapabilities: 'string[]',
  profileHash: 'string',
});

type ContractProfile = typeof ContractProfile.infer;

export interface RewrittenAppSnapshot {
  readonly dir: string;
  readonly previousProfileHash: string;
  readonly profileHash: string;
}

/** Gives the app snapshot under the emitted storage hash the emitted required capabilities and profile hash when it holds others, as after a release changes a target's required capabilities. `db migrate --to <ref>` signs with the snapshot's profile. The rest of the snapshot stays: `migration.ts` files import its types. */
export async function rewriteStaleAppSnapshotProfile(inputs: {
  readonly migrationsDir: string;
  readonly storageHash: string;
  readonly emittedContractJson: string;
  readonly emittedContractDts: string;
}): Promise<RewrittenAppSnapshot | undefined> {
  const { migrationsDir, storageHash } = inputs;
  if (!(await hasContractSnapshot(migrationsDir, storageHash))) return undefined;

  const emitted = ContractProfile.assert(JSON.parse(inputs.emittedContractJson));
  const snapshot = ContractProfile(await readContractSnapshotJson(migrationsDir, storageHash));
  if (
    snapshot instanceof type.errors ||
    snapshot.target !== emitted.target ||
    sameProfile(snapshot, emitted)
  ) {
    return undefined;
  }

  const dir = contractSnapshotDir(migrationsDir, storageHash);
  const contractDts = await readFile(join(dir, 'contract.d.ts'), 'utf-8');
  await writeContractSnapshot(
    migrationsDir,
    storageHash,
    {
      contractJson: {
        ...snapshot,
        requiredCapabilities: emitted.requiredCapabilities,
        profileHash: emitted.profileHash,
      },
      contractDts: withProfileTypesOf(
        contractDts,
        singleLineDeclarations(inputs.emittedContractDts),
      ),
    },
    { whenPresent: 'replace' },
  );
  return { dir, previousProfileHash: snapshot.profileHash, profileHash: emitted.profileHash };
}

function sameProfile(a: ContractProfile, b: ContractProfile): boolean {
  return (
    a.profileHash === b.profileHash &&
    a.requiredCapabilities.length === b.requiredCapabilities.length &&
    a.requiredCapabilities.every((key, index) => key === b.requiredCapabilities[index])
  );
}

const PROFILE_TYPES = [
  /export type ProfileHash = [^;]*;/g,
  /readonly requiredCapabilities: [^;]*;/g,
] as const;

/** The snapshot's `contract.d.ts` with the declarations of the profile hash and the required capabilities taken from the emitted one. A declaration found other than once in either stays as it is: the signature comes from `contract.json`. */
function withProfileTypesOf(snapshotDts: string, emittedDts: string): string {
  return PROFILE_TYPES.reduce((text, pattern) => {
    const [found, ...more] = text.match(pattern) ?? [];
    const [emitted, ...moreEmitted] = emittedDts.match(pattern) ?? [];
    if (found === undefined || emitted === undefined || more.length > 0 || moreEmitted.length > 0) {
      return text;
    }
    return text.replace(found, () => emitted);
  }, snapshotDts);
}
