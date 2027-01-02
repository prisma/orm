import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { type CliInvocation, cliCommand } from './printed-command';

/**
 * What the application's signature says to `db init`, which is for a database's first contract: there is none yet, or that of the empty contract after a rollback (`first-contract`), or it names the contract of the run, or another one.
 */
export type SignatureState = 'first-contract' | 'signed' | 'signed-with-another-contract';

export function signatureStateOf(
  signatureHash: string | undefined,
  contractHash: string,
): SignatureState {
  if (signatureHash === undefined || signatureHash === EMPTY_CONTRACT_HASH) return 'first-contract';
  return signatureHash === contractHash ? 'signed' : 'signed-with-another-contract';
}

export const SIGNED_WITH_ANOTHER_CONTRACT =
  "This database is signed with another contract, and `db init` is only for a database's first contract";

/** What to use in place of `db init` on a database that is signed with another contract. */
export function insteadOfDbInit(invocation: CliInvocation): string {
  return `If the database's contract is the newer one, deploy the newer application instead. Otherwise, use \`${cliCommand(invocation, 'db update')}\`, and look at its \`--dry-run\` first, or use a migration.`;
}

/** Without a full stop, as the label of an action. */
export const KEEP_NEEDED_DATA =
  "Whatever you run next, don't let it drop anything whose data you still need. Copy that data first, to its new place or into a backup";
