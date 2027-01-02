import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import type { Diagnostic } from '@prisma/cli-engine/protocol';
import type { ControlClient } from '../../control-api/types';
import { chooseAction } from '../../utils/next-actions';
import { type CliInvocation, cliCommand } from '../../utils/printed-command';

export interface StorageHashMismatch {
  /** The storage hash in the application's signature, before the run. */
  readonly signatureHash: string;
  /** The storage hash of the contract that the run was given. */
  readonly contractHash: string;
}

/**
 * Reads the application's signature, and returns both hashes if it names another contract. A signature that cannot be read counts as none: the run reads it again, and either reports the failure or first brings Prisma's own tables up to date.
 */
export async function readStorageHashMismatch(
  client: Pick<ControlClient, 'readSignature'>,
  contractHash: string | undefined,
): Promise<StorageHashMismatch | undefined> {
  if (contractHash === undefined) return undefined;
  const signature = await client.readSignature().catch(() => null);
  const signatureHash = signature?.storageHash;
  return signatureHash === undefined ||
    signatureHash === contractHash ||
    signatureHash === EMPTY_CONTRACT_HASH
    ? undefined
    : { signatureHash, contractHash };
}

/**
 * Warns that `db init` ran, or would run, on a database that is signed with another contract. It names no command as the next one: which is right depends on what changed in the contract, and a wrong one drops data.
 */
export function signedWithAnotherContractWarning(
  { signatureHash, contractHash }: StorageHashMismatch,
  mode: 'plan' | 'apply',
  invocation: CliInvocation,
): Diagnostic {
  const update = cliCommand(invocation, 'db update');
  const refusal = 'From Prisma 9 on, `db init` refuses such a database.';
  const texts =
    mode === 'plan'
      ? {
          summary:
            "This database is signed with another contract, and `db init` is only for a database's first contract",
          why: `\`db init\` only adds what is missing. If the stored name of a model or field has changed, it creates the new one without the data, which stays in the old one. If the database's contract is the newer one, deploy the newer application instead. Otherwise, use \`${update}\`, and look at its \`--dry-run\` first, or use a migration. The database is signed with contract ${signatureHash}. ${refusal}`,
        }
      : {
          summary:
            'This database was signed with another contract, and `db init` only adds what is missing',
          why: `If the stored name of a model or field has changed, \`db init\` created the new one without the data, which is still in the old one. For the next change of the contract, use \`${update}\` or a migration, not \`db init\`. The database was signed with contract ${signatureHash}. ${refusal}`,
        };
  return {
    code: 'CONTRACT.SIGNATURE_MISMATCH',
    severity: 'warn',
    ...texts,
    nextActions: [
      chooseAction(
        "Whatever you run next, don't let it drop anything whose data you still need. Copy that data first, to its new place or into a backup",
      ),
    ],
    meta: { expected: contractHash, actual: signatureHash },
  };
}
