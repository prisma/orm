import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import type { Diagnostic } from '@prisma/cli-engine/protocol';
import type { ControlClient } from '../../control-api/types';
import { chooseAction } from '../../utils/next-actions';
import { type CliInvocation, cliCommand } from '../../utils/printed-command';

/** The hashes of the contract that the application's signature names, and of the one that the run was given. */
export interface OtherSignedContract {
  readonly signed: string;
  readonly given: string;
}

/**
 * Both contracts, if the application's signature names another one than `given`. A signature that cannot be read counts as none, because the run reads it again and reports the failure itself.
 */
export async function otherSignedContract(
  client: Pick<ControlClient, 'readSignature'>,
  given: string | undefined,
): Promise<OtherSignedContract | undefined> {
  if (given === undefined) return undefined;
  const signature = await client.readSignature().catch(() => null);
  const signed = signature?.storageHash;
  return signed === undefined || signed === given || signed === EMPTY_CONTRACT_HASH
    ? undefined
    : { signed, given };
}

/**
 * Warns that `db init` ran, or would run, on a database that is signed with another contract. It names no command as the next one: which is right depends on what changed in the contract, and a wrong one drops data.
 */
export function signedWithAnotherContractWarning(
  { signed, given }: OtherSignedContract,
  mode: 'plan' | 'apply',
  invocation: CliInvocation,
): Diagnostic {
  const update = cliCommand(invocation, 'db update');
  const refusal = 'From Prisma 9 on, `db init` refuses such a database.';
  const texts =
    mode === 'plan'
      ? {
          summary:
            "`db init` is for a database's first contract, and this database is signed with another one",
          why: `It is signed with contract ${signed}. \`db init\` only adds what is missing. If the stored name of a model or field has changed, the new name starts empty, and the data stays under the old one. For a changed contract, use \`${update}\` or a migration. ${refusal}`,
        }
      : {
          summary:
            'This database was signed with another contract, and `db init` only adds what is missing',
          why: `If the stored name of a model or field has changed, the new name starts empty, and the data is still under the old one. The database was signed with contract ${signed}. For the next change of the contract, use \`${update}\` or a migration, not \`db init\`. ${refusal}`,
        };
  return {
    code: 'CONTRACT.SIGNATURE_MISMATCH',
    severity: 'warn',
    ...texts,
    nextActions: [
      chooseAction(
        "Whatever you run next, don't let it drop anything whose data you still need. Copy the data first",
      ),
    ],
    meta: { expected: given, actual: signed },
  };
}
