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
  signatureLocation: string,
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
  if (violations.length === 0) {
    return orphanSignaturesError(section.orphanSignatures, migrationsDir, signatureLocation);
  }
  for (const orphan of section.orphanSignatures) {
    violations.push({
      kind: 'orphanSignature',
      spaceId: orphan.space,
      remediation: orphanSignatureAdvice([orphan], migrationsDir, signatureLocation).fix,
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

/**
 * What to do about orphan signatures: signatures of extensions this project does not use whose contract the repository does not hold. In order: restore each snapshot, run the version of the project that uses the extension, and, when neither applies, delete the row.
 */
export function orphanSignatureAdvice(
  orphans: readonly OrphanSignature[],
  migrationsDir: string,
  signatureLocation: string,
): { readonly causes: string; readonly fix: string } {
  const snapshotDirOf = ({ storageHash }: OrphanSignature) =>
    join(migrationsDir, CONTRACT_SNAPSHOTS_DIRNAME, storageHash);
  const extensions = orphans.map(({ space }) => `"${space}"`).join(', ');
  const one = orphans.length === 1;
  const snapshots = orphans.map((orphan) => `\`${snapshotDirOf(orphan)}/\``).join(', ');
  const restore = orphans
    .map((orphan) => {
      const dir = snapshotDirOf(orphan);
      return `\`git log --diff-filter=D -- ${dir}\` finds the commit that deleted the snapshot of extension "${orphan.space}", and \`git checkout <commit>^ -- ${dir}\` restores it; if \`git log\` prints nothing, that snapshot was never committed, so go on to the next step`;
    })
    .join('; ');
  const deletes = orphans
    .map(
      ({ space, storageHash }) =>
        `on PostgreSQL, MySQL or SQLite: \`DELETE FROM ${signatureLocation} WHERE space = '${space}' AND core_hash = '${storageHash}';\`; on MongoDB: \`db.${signatureLocation}.deleteOne({ _id: '${space}', storageHash: '${storageHash}' })\``,
    )
    .join('. Then ');
  return {
    causes: `The database records ${one ? 'extension' : 'extensions'} ${extensions}, which this project does not list in \`extensions\`, and this repository has no copy of the contract ${one ? 'it' : 'each'} recorded (${snapshots}). Either this project used to have ${one ? 'the extension' : 'them'} and the snapshot is missing, for example never committed or deleted, or another deployment or branch of the project that uses ${one ? 'it' : 'them'} shares this database.`,
    fix: [
      `If this project used to have ${one ? 'the extension' : 'them'}, restore ${snapshots} from version control and run the command again, which then removes the ${one ? 'record' : 'records'}: ${restore}.`,
      `If another deployment or branch of the project that uses ${one ? 'the extension' : 'them'} shares this database, such as a shared development database, run the command from that version, or use a database of your own.`,
      `If neither applies, delete the ${one ? 'record' : 'records'} from \`${signatureLocation}\` yourself: ${deletes}. This is safe only when no version of the project that uses ${one ? 'the extension' : 'them'} runs against this database; the objects ${one ? 'it' : 'they'} created stay.`,
    ].join(' '),
  };
}

/**
 * The error for orphan signatures: signatures of extensions this project does not use whose contract the repository does not hold. `db init` and `db update` refuse with it, and `db verify` reports it when they are its only finding.
 */
export function orphanSignaturesError(
  orphans: readonly OrphanSignature[],
  migrationsDir: string,
  signatureLocation: string,
): CliStructuredError | null {
  const [first] = orphans;
  if (first === undefined) return null;
  const advice = orphanSignatureAdvice(orphans, migrationsDir, signatureLocation);
  const one = orphans.length === 1;
  const summary = one
    ? `The database records extension "${first.space}", which this project does not use, and the repository has no copy of the contract it recorded`
    : `The database records ${orphans.length} extensions this project does not use, and the repository has no copy of the contracts they recorded`;
  return new CliStructuredError('MIGRATION.CONTRACT_SPACE_VIOLATION', summary, {
    why: `Prisma keeps in \`${signatureLocation}\` a record, called a signature, of the contract each extension's part of the database is at. ${advice.causes} Prisma cannot tell whether a version of the project that uses ${one ? 'that extension' : 'those extensions'} still depends on ${one ? 'it' : 'them'}.`,
    fix: advice.fix,
    docsUrl: 'https://pris.ly/contract-spaces',
    meta: {
      violations: orphans.map(({ space }) => ({ kind: 'orphanSignature', spaceId: space })),
    },
  });
}
