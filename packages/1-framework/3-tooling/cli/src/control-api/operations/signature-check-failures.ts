import { CONTRACT_SNAPSHOTS_DIRNAME } from '@internal/framework-components/control';
import type {
  ContractSignatureCheckResult,
  OrphanSignature,
} from '@internal/migration-tools/aggregate-verification';
import { InvariantError } from '@internal/utils/invariant-error';
import type { FutureCase } from '@internal/utils/types';
import type { NextAction } from '@prisma/cli-engine/protocol';
import { join } from 'pathe';
import { CliStructuredError } from '../../utils/cli-errors';
import { chooseAction, runCommandAction } from '../../utils/next-actions';
import { type CliInvocation, cliCommand } from '../../utils/printed-command';

/** The error `db verify` reports for the signature checks that failed, or `null` when none did. `db verify` does not read the database's change policy, which can forbid a command that changes the database. So such a command stands in the text of a `user-choice`, with the condition under which it applies, and never as a `run-command`. */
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
  const advice: (readonly NextAction[])[] = [];
  for (const [spaceId, result] of section.perSpace) {
    if (result.kind === 'ok' || result.kind === 'absent') continue;
    if (result.kind === 'hashMismatch') {
      const update = cliCommand(invocation, 'db update');
      const applyOnDisk = `Apply on-disk migrations under \`${migrationsDir}/${spaceId}/\` to advance the contract signature, or remove the conflicting signature row.`;
      const isApp = spaceId === appSpaceId;
      violations.push({
        kind: 'hashMismatch',
        spaceId,
        remediation: isApp
          ? `Run \`${update}\` to advance the contract signature, or roll the database back to the recorded hash.`
          : applyOnDisk,
      });
      advice.push(
        isApp
          ? [
              chooseAction(
                `If this contract is the one the database should be at, and the database's change policy permits reconcile, run \`${update}\` to advance the contract signature.`,
              ),
              chooseAction('Or roll the database back to the recorded hash.'),
            ]
          : [chooseAction(applyOnDisk)],
      );
      continue;
    }
    if (result.kind === 'missingInvariants') {
      const remediation = `Re-apply the migrations under \`${migrationsDir}/${spaceId}/\` so the contract signature carries invariants: ${result.missing.join(', ')}.`;
      violations.push({ kind: 'invariantsMismatch', spaceId, remediation });
      advice.push([chooseAction(remediation)]);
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
      remediation: orphanSignatureAdvice([orphan], migrationsDir, signatureLocation).remediation,
    });
  }
  const [firstAdvice] = advice;
  const lines = violations.map((v) => `- [${v.kind}] ${v.spaceId}: ${v.remediation}`);
  const summary =
    violations.length === 1
      ? 'Contract-space verifier found a violation'
      : `Contract-space verifier found violations (${violations.length})`;
  return new CliStructuredError('MIGRATION.CONTRACT_SPACE_VIOLATION', summary, {
    why: `The on-disk \`${migrationsDir}/\` directory, the \`extensions\` declaration, and the contract signature rows in the database are not in agreement.\n${lines.join('\n')}`,
    nextActions: firstAdvice ?? [chooseAction('Review and reconcile the violations listed above.')],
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
): {
  readonly causes: string;
  /** `nextActions` as one text. `db verify` gives it for each orphan signature in its list of violations. */
  readonly remediation: string;
  readonly nextActions: readonly NextAction[];
} {
  const snapshotDirOf = ({ storageHash }: OrphanSignature) =>
    join(migrationsDir, CONTRACT_SNAPSHOTS_DIRNAME, storageHash);
  const extensions = orphans.map(({ space }) => `"${space}"`).join(', ');
  const one = orphans.length === 1;
  const snapshots = orphans.map((orphan) => `\`${snapshotDirOf(orphan)}/\``).join(', ');
  const restores = orphans.map((orphan) => {
    const dir = snapshotDirOf(orphan);
    return {
      space: orphan.space,
      find: `git log --diff-filter=D -- ${dir}`,
      checkout: `git checkout <commit>^ -- ${dir}`,
    };
  });
  const restore = restores
    .map(
      ({ space, find, checkout }) =>
        `\`${find}\` finds the commit that deleted the snapshot of extension "${space}", and \`${checkout}\` restores it; if \`git log\` prints nothing, that snapshot was never committed, so go on to the next step`,
    )
    .join('; ');
  const usedToHave = `If this project used to have ${one ? 'the extension' : 'them'}`;
  const sharedDatabase = `If another deployment or branch of the project that uses ${one ? 'the extension' : 'them'} shares this database, such as a shared development database, run the command from that version, or use a database of your own.`;
  const deletes = orphans
    .map(
      ({ space, storageHash }) =>
        `the record of space "${space}" whose storage hash is "${storageHash}"`,
    )
    .join(', and ');
  const deleteRecords = `If neither applies, delete the ${one ? 'record' : 'records'} from \`${signatureLocation}\` yourself: ${deletes}. This is safe only when no version of the project that uses ${one ? 'the extension' : 'them'} runs against this database; the objects ${one ? 'it' : 'they'} created stay.`;
  return {
    causes: `The database records ${one ? 'extension' : 'extensions'} ${extensions}, which this project does not list in \`extensions\`, and this repository has no copy of the contract ${one ? 'it' : 'each'} recorded (${snapshots}). Either this project used to have ${one ? 'the extension' : 'them'} and the snapshot is missing, for example never committed or deleted, or another deployment or branch of the project that uses ${one ? 'it' : 'them'} shares this database.`,
    remediation: [
      `${usedToHave}, restore ${snapshots} from version control and run the command again, which then removes the ${one ? 'record' : 'records'}: ${restore}.`,
      sharedDatabase,
      deleteRecords,
    ].join(' '),
    nextActions: [
      ...restores.flatMap(({ space, find, checkout }) => [
        runCommandAction(
          `${usedToHave}, find the commit that deleted the snapshot of extension "${space}"; if this command prints nothing, that snapshot was never committed, so go on to the advice for a shared database`,
          find,
        ),
        runCommandAction(
          `Then restore the snapshot of extension "${space}" from version control`,
          checkout,
        ),
      ]),
      chooseAction(
        `Then run the command that gave this error again, which then removes the ${one ? 'record' : 'records'}.`,
      ),
      chooseAction(sharedDatabase),
      chooseAction(deleteRecords),
    ],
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
    nextActions: advice.nextActions,
    docsUrl: 'https://pris.ly/contract-spaces',
    meta: {
      violations: orphans.map(({ space }) => ({ kind: 'orphanSignature', spaceId: space })),
    },
  });
}
