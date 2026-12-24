import { readFileSync, realpathSync } from 'node:fs';
import { APP_SPACE_ID } from '@internal/framework-components/control';
import { contractSnapshotDir } from '@internal/migration-tools/contract-snapshot-store';
import { APP_UPGRADE_GUIDES_URL } from '@internal/utils/upgrade-guides';
import type { NextAction } from '@prisma/cli-engine/protocol';
import { join, relative } from 'pathe';
import { advisesDbFlag, type CliInvocation, cliCommand, selfEmitCommand } from './printed-command';

/**
 * The typed remediation the CLI attaches to its own errors and findings.
 * Constructors live here rather than in any library the CLI calls: naming a
 * runnable invocation is something only the CLI can do.
 */
export function runCommandAction(label: string, command: string): NextAction {
  return { kind: 'run-command', label, command };
}

/** Advice the user carries out or decides on themselves, such as changing data in the database or choosing between plans; it has no command to run and edits no file. */
export function chooseAction(label: string): NextAction {
  return { kind: 'user-choice', label };
}

/** Advice that changes a file before anything runs again. */
export function editFileAction(label: string): NextAction {
  return { kind: 'edit-file', label };
}

export interface MigrationPackagePlace {
  readonly spaceId: string;
  readonly packageDir: string;
  readonly cwd: string;
}

/**
 * Whether running the migration's `migration.ts` writes its `migration.json` again under the same migration hash: it keeps the `createdAt` of a `migration.json` it can read, and writes the current time into one it cannot, which changes the hash.
 */
export function migrationTsKeepsItsHash(packageDir: string): boolean {
  let document: unknown;
  try {
    document = JSON.parse(readFileSync(join(packageDir, 'migration.json'), 'utf-8'));
  } catch {
    return false;
  }
  return typeof Reflect.get(Object(document), 'createdAt') === 'string';
}

/**
 * How a migration package whose files are wrong is put right. It is restored from version control. An application migration's `migration.json` and `ops.json` are written again by its `migration.ts`. That keeps the migration's hash when `migration.json` keeps its `createdAt`; otherwise it gives the migration a new hash, which only the ledger of a database that applied it records, so it is advised only where no database has. An extension's migration has no `migration.ts`: it comes with the extension, and `contract emit` writes a migration folder that is missing from the installed extension.
 */
export function migrationPackageRepairActions(place: MigrationPackagePlace): NextAction[] {
  const restore = chooseAction('Restore the migration package from version control');
  if (place.spaceId !== APP_SPACE_ID) {
    return [
      restore,
      runCommandAction(
        `Or delete the folder ${relative(place.cwd, place.packageDir)} and run this command, which emits contract.json from the contract source and writes the folder again from the installed extension when that version of the extension ships this migration`,
        '{bin} contract emit',
      ),
      chooseAction('Or install a version of the extension that ships its migrations'),
    ];
  }
  const runMigrationTs = `node "${relative(place.cwd, join(place.packageDir, 'migration.ts'))}"`;
  return [
    restore,
    migrationTsKeepsItsHash(place.packageDir)
      ? runCommandAction(
          'Or write migration.json and ops.json again from its migration.ts',
          runMigrationTs,
        )
      : runCommandAction(MIGRATION_TS_WITH_NEW_HASH, runMigrationTs),
  ];
}

const MIGRATION_TS_WITH_NEW_HASH =
  'Or, if no database has applied this migration, delete its migration.json if there is one and run this command, which writes migration.json and ops.json again with a new creation time, so the migration gets a new hash';

/** What is wrong with a migration whose `migration.ts` changed since its `ops.json` was written from it. */
export const OPS_OUT_OF_DATE = 'migration.ts has changed since ops.json was written from it';

export function opsOutOfDateReason(packageDir: string, cwd: string): string {
  return `db migrate runs ${relative(cwd, join(packageDir, 'ops.json'))}, so a change to the operations in migration.ts would not run.`;
}

const DEPLOYED_ALREADY = 'a deployed database already has this migration, stop:';
const SKILL_SAYS_HOW = 'The prisma-8 skill\'s section "ops.json is out of date" says how to decide';

/** How an out-of-date `ops.json` is written again. The condition comes first, because running the file can give the migration a new hash, which a database that applied it would not have. */
export function writeOpsAgainActions(packageDir: string, invocation: CliInvocation): NextAction[] {
  return [
    chooseAction(
      `If ${DEPLOYED_ALREADY} that database would never get the change, so it may belong in a new migration. ${SKILL_SAYS_HOW}`,
    ),
    runCommandAction(
      'Otherwise write ops.json again',
      selfEmitCommand(invocation, join(packageDir, 'migration.ts')),
    ),
  ];
}

/** How a damaged `ops.source.json` is repaired. Running the file comes last, for the reason in {@link writeOpsAgainActions}. */
export function opsSourceRepairActions(
  packageDir: string,
  invocation: CliInvocation,
): NextAction[] {
  return [
    chooseAction('Restore ops.source.json from version control'),
    chooseAction(
      `If it cannot be restored and ${DEPLOYED_ALREADY} migration.ts may hold a change that database would never get. ${SKILL_SAYS_HOW}`,
    ),
    runCommandAction(
      'Otherwise write it again',
      selfEmitCommand(invocation, join(packageDir, 'migration.ts')),
    ),
  ];
}

/** What to do about an out-of-date `ops.json` that came with an installed package, whose files nobody can commit. */
export const INSTALL_UP_TO_DATE_OPS: NextAction = chooseAction(
  'This migration comes with an installed package. Install a version of the package whose ops.json is up to date, or report it to the author of the package',
);

/** Whether `directory` is inside `node_modules`. A workspace package, which is only linked there, is not. */
export function isInstalledPackageFolder(directory: string): boolean {
  return realpathSync(directory).split(/[\\/]/).includes('node_modules');
}

/** A contract snapshot in the migrations directory, the space it belongs to, and that space's head: the emitted contract's hash for the application, the installed extension's for an extension. */
export interface SnapshotPlace {
  readonly spaceId: string;
  readonly hash: string;
  readonly headHash: string | undefined;
  /** For the application: whether a migration of its graph ends at the head. */
  readonly headReachedByMigration: boolean;
  readonly migrationsDir: string;
  readonly cwd: string;
}

/**
 * The command that writes a snapshot again once its folder is deleted, when there is one. Every command writes a snapshot only where none exists, and only at a space's head. For an extension, `contract emit` writes it from the installed extension. For the application, each command that writes it also changes the configured database or what it records: `db migrate` when a migration ends at the head, and `db sign` when none does, since `db migrate` cannot move the `db` ref to a contract no migration ends at.
 */
export function snapshotRewrite(place: SnapshotPlace): SnapshotRewrite | undefined {
  if (place.hash !== place.headHash) return undefined;
  return snapshotRewriteAt(
    { spaceId: place.spaceId, reachedByMigration: place.headReachedByMigration },
    relative(place.cwd, contractSnapshotDir(place.migrationsDir, place.hash)),
  );
}

/** A snapshot's folder, the command that writes it again once the folder is deleted, and everything that command does, ending with writing the snapshot. */
export interface SnapshotRewrite {
  readonly snapshotDirectory: string;
  readonly command: string;
  readonly effect: string;
}

/** The space a snapshot is the head of, and for the application whether a migration ends at it. */
export interface SnapshotHead {
  readonly spaceId: string;
  readonly reachedByMigration: boolean;
}

/** How the snapshot at the head of a space, in `snapshotDirectory`, is written again once deleted. The command repeats the `--config` and `--db` of `invocation`, so it acts on the same database. */
export function snapshotRewriteAt(
  head: SnapshotHead,
  snapshotDirectory: string,
  invocation?: CliInvocation,
): SnapshotRewrite {
  if (head.spaceId !== APP_SPACE_ID) {
    return {
      snapshotDirectory,
      command: cliCommand(invocation, 'contract emit'),
      effect:
        'emits contract.json from the contract source and writes the snapshot again from the installed extension',
    };
  }
  const database = advisesDbFlag(invocation)
    ? 'the database --db names'
    : 'the configured database';
  return head.reachedByMigration
    ? {
        snapshotDirectory,
        command: cliCommand(invocation, 'db migrate', ['--advance-ref', 'db']),
        effect: `applies any pending migrations to ${database}, then moves the db ref to contract.json and writes the snapshot again from it`,
      }
    : {
        snapshotDirectory,
        command: cliCommand(invocation, 'db sign'),
        effect: `checks that ${database} matches contract.json and records that in the database, then moves the db ref to contract.json and writes the snapshot again from it`,
      };
}

/** The ref that records which contract the configured database is at; moving it by hand makes the next plan start from a contract the database is not at. */
export const DATABASE_REF = 'db';

/** What moving a ref other than `db` changes, said wherever advice names `migration ref set` for one. */
export const REF_MOVE_EFFECT =
  'The ref then names a different contract, so whatever uses the ref, such as a deploy that migrates a database to it, changes with it';

/**
 * How a contract snapshot this release cannot read is put right: restoring a file edited by hand, the application's upgrade instructions when an earlier release wrote it, writing it again when a command does, and moving each ref that names it other than the `db` ref. An extension's snapshot comes from the extension, so the application's upgrade instructions are not offered for it.
 */
export function snapshotRepairActions(
  place: SnapshotPlace,
  options?: { readonly refNames?: readonly string[] },
): NextAction[] {
  const rewrite = snapshotRewrite(place);
  const isApp = place.spaceId === APP_SPACE_ID;
  return [
    chooseAction('If the file was edited by hand, restore it from version control'),
    ...(isApp
      ? [
          {
            kind: 'open-url' as const,
            label: 'If an earlier release wrote the snapshot, follow the app upgrade instructions',
            url: APP_UPGRADE_GUIDES_URL,
          },
        ]
      : []),
    ...(rewrite === undefined
      ? []
      : [
          runCommandAction(
            `Or delete ${rewrite.snapshotDirectory} and run this command, which ${rewrite.effect}`,
            rewrite.command,
          ),
        ]),
    ...(options?.refNames ?? [])
      .filter((name) => name !== DATABASE_REF)
      .map((name) =>
        runCommandAction(
          `Or point the ref "${name}" at a migration whose snapshot this release reads. ${REF_MOVE_EFFECT}`,
          `{bin} migration ref set ${name} <hash>`,
        ),
      ),
  ];
}
