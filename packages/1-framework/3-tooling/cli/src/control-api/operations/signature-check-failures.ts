import { CONTRACT_SNAPSHOTS_DIRNAME } from '@internal/framework-components/control';
import type {
  ContractSignatureCheckResult,
  OrphanSignature,
} from '@internal/migration-tools/aggregate-verification';
import { InvariantError } from '@internal/utils/invariant-error';
import type { FutureCase } from '@internal/utils/types';
import { join } from 'pathe';
import { CliStructuredError } from '../../utils/cli-errors';
import { type CliInvocation, cliCommand } from '../../utils/printed-command';

/** The error `db verify` reports for the signature checks that failed, or `null` when none did. */
export function mapSignatureCheckFailures(
  appSpaceId: string,
  section: {
    readonly perSpace: ReadonlyMap<string, ContractSignatureCheckResult>;
    /** Signatures of spaces outside the aggregate whose contract the repository does not hold. */
    readonly orphanSignatures: readonly OrphanSignature[];
  },
  migrationsDir: string,
  invocation: CliInvocation | undefined,
): CliStructuredError | null {
  const violations: Array<{
    kind: string;
    spaceId: string;
    remediation: string;
  }> = [];
  for (const [spaceId, result] of section.perSpace) {
    if (result.kind === 'ok' || result.kind === 'absent') continue;
    if (result.kind === 'hashMismatch') {
      violations.push({
        kind: 'hashMismatch',
        spaceId,
        remediation:
          spaceId === appSpaceId
            ? `Run \`${cliCommand(invocation, 'db update')}\` to advance the contract signature, or roll the database back to the recorded hash.`
            : `Apply on-disk migrations under \`${migrationsDir}/${spaceId}/\` to advance the contract signature, or remove the conflicting signature row.`,
      });
      continue;
    }
    if (result.kind === 'missingInvariants') {
      violations.push({
        kind: 'invariantsMismatch',
        spaceId,
        remediation: `Re-apply the migrations under \`${migrationsDir}/${spaceId}/\` so the contract signature carries invariants: ${result.missing.join(', ')}.`,
      });
      continue;
    }
    const later: FutureCase = result.kind;
    throw new InvariantError(`The signature check gave a result of kind "${later}".`);
  }
  for (const orphan of section.orphanSignatures) {
    violations.push({
      kind: 'orphanSignature',
      spaceId: orphan.space,
      remediation: orphanSignatureAdvice(orphan, migrationsDir).remedy,
    });
  }
  if (violations.length === 0) return null;
  const lines = violations.map((v) => `- [${v.kind}] ${v.spaceId}: ${v.remediation}`);
  const summary =
    violations.length === 1
      ? 'Contract-space verifier found a violation'
      : `Contract-space verifier found violations (${violations.length})`;
  return new CliStructuredError('MIGRATION.CONTRACT_SPACE_VIOLATION', summary, {
    why: `The on-disk \`${migrationsDir}/\` directory, the \`extensions\` declaration, and the contract signature rows in the database are not in agreement.\n${lines.join('\n')}`,
    fix: violations[0]?.remediation ?? 'Review and reconcile the violations listed above.',
    docsUrl: 'https://pris.ly/contract-spaces',
    meta: { violations },
  });
}

/** The commands that remove the signatures of spaces a project no longer has, as advice names them. */
export const COMMANDS_THAT_REMOVE_LEFTOVER_SIGNATURES =
  '`db init`, `db update`, a `db migrate` that applies something, or a `db sign` that signs every space';

/**
 * Why a signature of a space this project does not have, whose contract the repository does not hold, is there, and what to do about each cause.
 */
export function orphanSignatureAdvice(
  { space: spaceId, storageHash }: OrphanSignature,
  migrationsDir: string,
): { readonly causes: string; readonly remedy: string } {
  const snapshotDir = join(migrationsDir, CONTRACT_SNAPSHOTS_DIRNAME, storageHash);
  return {
    causes: `Either another version of this project uses this database and has space "${spaceId}", or this repository once had the space and its contract snapshot \`${snapshotDir}/\` is missing, for example never committed or deleted.`,
    remedy: `If another version of this project uses this database, deploy the version that has space "${spaceId}". If this repository once had the space, restore \`${snapshotDir}/\` from version control; the next command that writes signatures (${COMMANDS_THAT_REMOVE_LEFTOVER_SIGNATURES}) then removes the signature.`,
  };
}
