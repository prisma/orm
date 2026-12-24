import type { MigrationGraph } from '@internal/migration-tools/graph';
import { ifDefined } from '@internal/utils/defined';
import type { Diagnostic, NextAction } from '@prisma/cli-engine/protocol';
import { join, relative } from 'pathe';
import { newMigrationAt } from '../../control-api/operations/graph-queries';
import type { SkippedDataMigration } from '../../control-api/operations/skipped-data-migrations';
import { shellQuoted } from '../../control-api/statements/statement-flag';
import { chooseAction, editFileAction, runCommandAction } from '../../utils/next-actions';
import {
  type CliInvocation,
  cliCommand,
  quotedInvariants,
  selfDataMigrationText,
} from '../../utils/printed-command';

const REF_PLACEHOLDER = '<ref>';
const INVARIANT_PLACEHOLDER = '<invariantId>';

const RULE =
  'It starts and ends at the same contract, so `db migrate` runs it only when the ref it goes to requires an invariant the migration provides.';

interface SkippedContext {
  /** The ref the deploy goes to, when it goes to one. */
  readonly refName: string | undefined;
  readonly invocation: CliInvocation;
  /**
   * What reports it: `ref-set` has no database; `planned` describes a deploy that has not happened; `applied` one that has, with the contracts a migration written now can start from.
   */
  readonly deploy:
    | { readonly kind: 'ref-set' }
    | { readonly kind: 'planned' }
    | {
        readonly kind: 'applied';
        readonly graph: MigrationGraph;
        readonly targetHash: string;
        readonly emittedHash: string;
      };
}

function namedRefs(names: readonly string[]): string {
  return names.map((name) => `\`${name}\``).join(', ');
}

function reasonText(migration: SkippedDataMigration, refName: string | undefined): string {
  const { missing, requiredBy } = migration;
  if (missing.length === 0) {
    return 'It provides none, because its data operation has no `invariantId`.';
  }
  const ids = quotedInvariants(missing);
  if (refName === undefined) return `No ref requires ${ids}.`;
  if (requiredBy.length === 0) return `Ref \`${refName}\` does not require ${ids}.`;
  const others = `${requiredBy.length === 1 ? 'Ref' : 'Refs'} ${namedRefs(requiredBy)}`;
  return `${others} ${requiredBy.length === 1 ? 'requires' : 'require'} ${ids}; ref \`${refName}\` does not.`;
}

function leftBehindText(migration: SkippedDataMigration, context: SkippedContext): string {
  if (!migration.leftBehind) return '';
  return context.deploy.kind === 'applied'
    ? ' The database has now left that contract, so the migration can no longer run there.'
    : ' This deploy takes the database past that contract, so it is the last one that can run the migration, and a migration it does run may remove the data this one reads.';
}

function addInvariantsCommand(
  invocation: CliInvocation,
  refName: string | undefined,
  ids: readonly string[],
): string {
  return cliCommand(invocation, 'migration ref invariant add', [
    refName === undefined ? REF_PLACEHOLDER : shellQuoted(refName),
    ...(ids.length === 0 ? [INVARIANT_PLACEHOLDER] : ids.map(shellQuoted)),
  ]);
}

function migrateCommand(invocation: CliInvocation, refName: string | undefined): string {
  return cliCommand(invocation, 'db migrate', [
    '--to',
    refName === undefined ? REF_PLACEHOLDER : shellQuoted(refName),
  ]);
}

function provideInvariantActions(migration: SkippedDataMigration, cwd: string): NextAction[] {
  const migrationTs = relative(cwd, join(migration.dirPath, 'migration.ts'));
  return [
    editFileAction(
      `To run it, first give the operation whose class is \`data\` in ${migrationTs} an \`invariantId\`: a name for this data change that no other migration provides. If its \`dataTransform\` takes none, add it to the operation it returns: \`{ ...dataTransform({ … }), invariantId: '…' }\``,
    ),
    runCommandAction('Write the id into its migration.json', `node "${migrationTs}"`),
  ];
}

function runItActions(migration: SkippedDataMigration, context: SkippedContext): NextAction[] {
  const { refName, invocation } = context;
  const { missing, dirName } = migration;
  return [
    ...(missing.length === 0 ? provideInvariantActions(migration, invocation.cwd) : []),
    ...(refName === undefined
      ? [
          runCommandAction(
            'To run it, use a ref that names its contract. If none does, create one',
            cliCommand(invocation, 'migration ref set', [REF_PLACEHOLDER, dirName]),
          ),
        ]
      : []),
    runCommandAction(
      refName === undefined
        ? 'Make that ref require the data change'
        : `If the databases \`${refName}\` deploys to need this data change, make the ref require it`,
      addInvariantsCommand(invocation, refName, missing),
    ),
    ...(context.deploy.kind === 'ref-set'
      ? []
      : [
          runCommandAction(
            migration.leftBehind && refName === undefined
              ? 'Run it on this database, before the deploy that leaves its contract'
              : 'Then run it on this database',
            migrateCommand(invocation, refName),
          ),
        ]),
  ];
}

/** An id for a migration that provides none, from the name in its directory. */
function idFromDirName(dirName: string): string {
  return dirName.replace(/^\d{8}T\d{4,6}_/, '').replaceAll('_', '-');
}

function writeAgainAction(
  migration: SkippedDataMigration,
  context: SkippedContext,
  applied: Extract<SkippedContext['deploy'], { readonly kind: 'applied' }>,
): NextAction {
  const { refName, invocation } = context;
  const invariants =
    migration.missing.length === 0 ? [idFromDirName(migration.dirName)] : migration.missing;
  const steps = selfDataMigrationText(invocation, {
    target: refName === undefined ? `"${applied.targetHash}"` : `\`${refName}\``,
    invariants,
    newMigration: newMigrationAt(
      { graph: applied.graph, emittedHash: applied.emittedHash },
      applied.targetHash,
    ),
    apply: `${addInvariantsCommand(invocation, refName, invariants)}\` and \`${migrateCommand(invocation, refName)}`,
  });
  return chooseAction(
    `If the data change is still needed and the data it reads is still there, write it again. ${steps}`,
  );
}

function intendedAction(migration: SkippedDataMigration): NextAction {
  const { requiredBy } = migration;
  if (requiredBy.length > 0) {
    return chooseAction(
      `If only the databases ${namedRefs(requiredBy)} ${requiredBy.length === 1 ? 'deploys' : 'deploy'} to need this data change, there is nothing to do`,
    );
  }
  return chooseAction(
    migration.partlyRecorded
      ? 'If this is intended, there is nothing to do. Keep the migration, because this database has applied it'
      : 'If this is intended and no database has applied the migration, delete its directory',
  );
}

/**
 * Says that a deploy does not run `migration`, then how to make it run, then what to do if that is intended. An `info` when another ref requires it, since its deploys run it.
 */
export function skippedDataMigrationDiagnostic(
  migration: SkippedDataMigration,
  context: SkippedContext,
): Diagnostic {
  const { refName, deploy } = context;
  const { dirName, missing, requiredBy } = migration;
  const command = refName === undefined ? 'db migrate' : `db migrate --to ${refName}`;
  return {
    code: 'MIGRATION.DATA_CHANGE_NOT_RUN',
    severity: requiredBy.length > 0 ? 'info' : 'warn',
    summary:
      deploy.kind === 'applied'
        ? `This deploy did not run migration ${dirName}`
        : `\`${command}\` does not run migration ${dirName}`,
    why: `${RULE} ${reasonText(migration, refName)}${leftBehindText(migration, context)}`,
    nextActions: [
      ...(deploy.kind === 'applied' && migration.leftBehind
        ? [writeAgainAction(migration, context, deploy)]
        : runItActions(migration, context)),
      intendedAction(migration),
    ],
    meta: {
      dirName,
      invariants: [...missing],
      ...ifDefined('ref', refName === undefined ? undefined : { name: refName }),
      ...ifDefined('requiredBy', requiredBy.length === 0 ? undefined : [...requiredBy]),
    },
  };
}
