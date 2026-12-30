import type { PlanMigration } from '@internal/family-sql/control';
import {
  APP_SPACE_ID,
  type DatabasePolicies,
  isPrismaContractSpace,
  type MigrationRunnerFailure,
} from '@internal/framework-components/control';
import type { NextAction } from '@internal/utils/structured-error';
import { APP_UPGRADE_GUIDES_URL } from '@internal/utils/upgrade-guides';
import type { Op } from './operations';

/** How far a space's apply got; it stays set however the apply ends, a thrown error included. */
export interface SpaceProgress {
  /** Whether the apply changed the database, its signature and ledger included. */
  changedDatabase: boolean;
  /** Whether a statement of an operation changed the database, or may have, because no answer came. */
  operationsChangedDatabase: boolean;
  /** The contract the space's signature recorded when the apply began, `null` for no signature, and `undefined` until the apply has compared it with its plan. */
  startedAt: string | null | undefined;
  /** The migration being applied. */
  current: PlanMigration | undefined;
  /** How many migrations the plan has. */
  migrationCount: number;
  /** The migrations this apply recorded, which no later run repeats. */
  recorded: readonly PlanMigration[];
  /** The migrations whose record was being committed when the apply stopped: whether they are recorded is not known. */
  committing: readonly PlanMigration[];
  /** The operations of the current migration whose statements all ran, or that were found done. */
  finished: readonly Op[];
  /** The operation that stopped after one of its statements ran, or, when it has no check, may have run. */
  partlyRun: Op | undefined;
  /** Whether the server refused a statement because a table, column, index or constraint it names is missing, or is there already. */
  schemaNotAsExpected: boolean;
}

export function newSpaceProgress(): SpaceProgress {
  return {
    changedDatabase: false,
    operationsChangedDatabase: false,
    startedAt: undefined,
    current: undefined,
    migrationCount: 0,
    recorded: [],
    committing: [],
    finished: [],
    partlyRun: undefined,
    schemaNotAsExpected: false,
  };
}

/** The operations of the stopped migration that the next run runs again on what is there now, although they ran. */
export interface RepeatedOperations {
  /** Those without a check, and those that delete or change rows and whose check no longer holds. */
  readonly certain: readonly Op[];
  /** Those that delete or change rows and whose check could not be asked. */
  readonly unchecked: readonly Op[];
  readonly partlyRun: Op | undefined;
}

/** What a failure says beyond its own text: sentences for its `why`, and steps, when the command line's general advice would do harm. */
export interface StopText {
  readonly why?: string;
  readonly nextActions?: readonly NextAction[];
}

const UPGRADE_SECTION = '"mysql-recorded-migrations" in the upgrade instructions';

const FLAGS = 'with the same --db and --config as this command';

const SIGN_SKIPS_DATA =
  'db sign compares only the schema, so it can record data changes that have not run.';

/** The directory of the migration, or `undefined` when it has none, as under `db update`. */
function nameOf(migration: PlanMigration | undefined): string | undefined {
  const dirName = migration?.edge?.dirName;
  return dirName === '' ? undefined : dirName;
}

function quoted(names: readonly string[]): string {
  const all = names.map((name) => JSON.stringify(name));
  const last = all.at(-1) ?? '';
  return all.length < 2 ? last : `${all.slice(0, -1).join(', ')} and ${last}`;
}

function areRecorded(migrations: readonly PlanMigration[]): string {
  const names = migrations.flatMap((migration) => nameOf(migration) ?? []);
  return names.length === 1
    ? `migration ${quoted(names)} is recorded`
    : `migrations ${quoted(names)} are recorded`;
}

/** Which migrations are recorded, and where the next run starts. */
function whereTheNextRunStarts(
  progress: Readonly<SpaceProgress>,
  stopped: string,
  signingExplained: boolean,
): string | undefined {
  const { startedAt, recorded, committing } = progress;
  if (committing.length > 0) {
    return `Whether ${areRecorded(committing)} is not known here; migration status shows it.`;
  }
  if (recorded.length > 0) {
    const done = areRecorded(recorded);
    const next = `${done.charAt(0).toUpperCase()}${done.slice(1)}, so the next run starts at migration ${JSON.stringify(stopped)}.`;
    return startedAt === null
      ? `${next} The database has a contract signature now.${signingExplained ? '' : ` ${SIGN_SKIPS_DATA}`}`
      : next;
  }
  return typeof startedAt === 'string'
    ? `The database is recorded at contract ${startedAt}, so the next run starts at migration ${JSON.stringify(stopped)} again.`
    : undefined;
}

function operationsNamed(operations: readonly Op[]): string {
  return `${operations.length === 1 ? 'operation' : 'operations'} ${quoted(operations.map(({ id }) => id))}`;
}

function repeatedOperations(
  { certain, unchecked, partlyRun }: RepeatedOperations,
  stopped: string,
  mayBeRecorded: boolean,
): StopText | undefined {
  const all = [...certain, ...unchecked, ...(partlyRun === undefined ? [] : [partlyRun])];
  if (all.length === 0) return undefined;
  const of = `of migration ${JSON.stringify(stopped)}`;
  const sentences = [
    certain.length === 0
      ? undefined
      : `The next run repeats ${operationsNamed(certain)} ${of}, because no check shows that ${certain.length === 1 ? 'it has' : 'they have'} finished.`,
    unchecked.length === 0
      ? undefined
      : `Whether ${certain.length === 0 ? 'the next run' : 'it'} repeats ${operationsNamed(unchecked)}${certain.length === 0 ? ` ${of}` : ' too'} is not known, because the check could not be asked.`,
    partlyRun === undefined
      ? undefined
      : `Operation ${JSON.stringify(partlyRun.id)} ${of} stopped after a part of it had run, or may have run, and the next run begins it anew.`,
    'That can delete or change rows that are there now.',
  ];
  const named = `${operationsNamed(all)} ${of}`;
  return {
    why: `${mayBeRecorded ? 'Only if it is still pending: ' : ''}${sentences.filter((sentence) => sentence !== undefined).join(' ')}`,
    nextActions: [
      {
        kind: 'user-choice',
        label: `${mayBeRecorded ? `Look at migration status first, ${FLAGS}. If migration ${JSON.stringify(stopped)} is no longer pending, change nothing and run the command again. Only if it is still pending: before` : 'Before'} you run the command again, look at what ${named} did, and change the database so that repeating it does no harm: for example, if a later operation renamed a table or a column to a name that is dropped, rename it back. If you can't tell what would be deleted or changed, don't run the command. Afterwards resolve the cause that the failure names, and run the command`,
      },
    ],
  };
}

/** The steps for a check or statement that found the schema other than the migration expects. Somebody may read only one of them, so each begins with `condition`, which rules out an earlier stop. */
function adaptSteps(condition: string, space: string, stopped: string): readonly NextAction[] {
  const compare = `${condition === '' ? 'See' : `${condition.trimEnd()}: see`} with db verify how the database differs from the contract, ${FLAGS}`;
  return space === APP_SPACE_ID
    ? [
        {
          kind: 'user-choice',
          label: `${compare}. Change the database, or migration ${JSON.stringify(stopped)} if no database has applied it, so that they agree, and run the command again`,
        },
        {
          kind: 'open-url',
          label: `${condition === '' ? 'If' : `${condition}and`} migration ${JSON.stringify(stopped)} is wrong and a database has applied it, leave its files as they are, and go around it with a new migration`,
          url: 'https://www.prisma.io/docs/orm/reference/error-reference/MIGRATION.INVALID_OPERATION_ENTRY',
        },
      ]
    : [
        {
          kind: 'user-choice',
          label: `${compare}. Change the database so that it fits migration ${JSON.stringify(stopped)}, which belongs to an extension, and run the command again`,
        },
      ];
}

/**
 * What is at stake when a migration finds the schema other than it expects, before an operation of the run changed anything. Migrations found done may be recorded by then. `db migrate` of 8.0.1 did not record the finished migrations of a run that stopped, so on such a database that migration may have finished, and doing what the failure says would run it again. The database does not show who stopped on it, so this is said whenever several migrations are pending, and whenever there is no signature.
 */
function earlierStop(
  progress: Readonly<SpaceProgress>,
  space: string,
  stopped: string,
  policies: DatabasePolicies | undefined,
): StopText | undefined {
  const { startedAt, operationsChangedDatabase, migrationCount } = progress;
  if (operationsChangedDatabase) return undefined;
  const upgradeStep = (stoppedBefore: string): NextAction => ({
    kind: 'open-url',
    label: `If ${stoppedBefore} on this database, first follow ${UPGRADE_SECTION}, and run no other Prisma command that changes the database`,
    url: APP_UPGRADE_GUIDES_URL,
  });
  if (startedAt !== null) {
    if (migrationCount < 2) return undefined;
    return {
      why: `If db migrate of Prisma 8.0.1 stopped on this database, migrations that finished are not recorded, and running them again can delete rows: ${UPGRADE_SECTION} covers that case.`,
      nextActions: [
        upgradeStep('db migrate of Prisma 8.0.1 ever stopped'),
        ...adaptSteps(
          'If db migrate of Prisma 8.0.1 never stopped on this database ',
          space,
          stopped,
        ),
      ],
    };
  }
  const signPermitted = policies === undefined || policies.change.includes('reconcile');
  return {
    why: `${space === APP_SPACE_ID ? 'The database' : `Contract space ${JSON.stringify(space)}`} had no contract signature when this run began. If an earlier db migrate stopped part way on it, migrations that finished may not be recorded, and running them again can delete rows: ${UPGRADE_SECTION} covers that case.${signPermitted ? ` ${SIGN_SKIPS_DATA}` : ''}`,
    nextActions: [
      upgradeStep('a db migrate ever stopped part way'),
      {
        kind: 'user-choice',
        label: signPermitted
          ? `If no db migrate ever stopped part way on this database, it was set up another way, and already matches the contract, adopt it with db sign, ${FLAGS}`
          : 'If no db migrate ever stopped part way on this database, and it was set up another way, report it to whoever owns the database, because its change policy permits only migrations',
      },
      ...adaptSteps(
        'If no db migrate ever stopped part way on this database, it does not match the contract yet, ',
        space,
        stopped,
      ),
    ],
  };
}

/**
 * What a failure of `db migrate` says of the migrations before the one that stopped, and the steps it needs of its own. The command line goes by the start of the run: on a database that had no signature then, it offers `db sign`, which would pass over the data changes that are left. `code` is `undefined` for an error that is not a failure of the runner, such as one of the driver.
 *
 * The steps name no command to copy: the runner does not know the `--db` and `--config` of the run, and a command without them would act on another database.
 */
export function stopText(
  code: MigrationRunnerFailure['code'] | undefined,
  progress: Readonly<SpaceProgress>,
  space: string,
  repeats: RepeatedOperations,
  policies: DatabasePolicies | undefined,
): StopText {
  const stopped = nameOf(progress.current);
  if (
    stopped === undefined ||
    progress.startedAt === undefined ||
    isPrismaContractSpace(space) ||
    code === 'MIGRATION.CONCURRENT_CHANGE'
  ) {
    return {};
  }
  const schemaDiffers = code === 'MIGRATION.PRECHECK_FAILED' || progress.schemaNotAsExpected;
  const earlier = schemaDiffers ? earlierStop(progress, space, stopped, policies) : undefined;
  const repeated = repeatedOperations(
    repeats,
    stopped,
    progress.committing.some((migration) => migration === progress.current),
  );
  const offeredSign = code === 'MIGRATION.PRECHECK_FAILED' && progress.startedAt === null;
  const nextActions =
    repeated?.nextActions ??
    earlier?.nextActions ??
    (offeredSign ? adaptSteps('', space, stopped) : undefined);
  const sentences = [
    earlier?.why,
    whereTheNextRunStarts(progress, stopped, earlier !== undefined),
    offeredSign && earlier === undefined && progress.recorded.length === 0
      ? `The database has no contract signature yet, and this run has changed it. ${SIGN_SKIPS_DATA}`
      : undefined,
    repeated?.why,
  ].filter((sentence) => sentence !== undefined);
  return {
    ...(sentences.length === 0 ? {} : { why: sentences.join(' ') }),
    ...(nextActions === undefined ? {} : { nextActions }),
  };
}
