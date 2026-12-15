import type { ContractSignatureCheckResult } from '@internal/migration-tools/aggregate-verification';
import { InvariantError } from '@internal/utils/invariant-error';
import type { FutureCase } from '@internal/utils/types';
import { CliStructuredError } from '../../utils/cli-errors';
import { type CliInvocation, cliCommand } from '../../utils/printed-command';

/** The error `db verify` reports for the signature checks that failed, or `null` when none did. */
export function mapSignatureCheckFailures(
  appSpaceId: string,
  section: {
    readonly perSpace: ReadonlyMap<string, ContractSignatureCheckResult>;
    readonly orphanSignatures: readonly { readonly spaceId: string; readonly row: unknown }[];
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
      spaceId: orphan.spaceId,
      remediation: `Add the corresponding extension to \`extensions\` in \`prisma.config.ts\`, or delete the orphan contract signature row for "${orphan.spaceId}".`,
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
