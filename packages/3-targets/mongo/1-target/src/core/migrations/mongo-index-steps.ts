import { docsUrlFor, type NextAction } from '@internal/utils/structured-error';
import {
  type Advice,
  adviceOfSteps,
  askExtensionAuthor,
  CORRECTED_MIGRATION_TS,
  choice,
  edit,
  emitContract,
  goAroundSteps,
  type OperationSource,
  planAgain,
  runCommandAgain,
  runMigrationTs,
  under,
} from '../mongo-target-errors';

const EMIT_CONTRACT = emitContract('After you changed the contract source');

const PLAN_AGAIN = planAgain(
  'Once the contract has changed, and if no database has finished this migration or a later one, plan a new migration in its place',
);

/** The section of the error reference with every step, which are too many for a message. */
function waysOut(heading: string, section: string): NextAction {
  return {
    kind: 'open-url',
    label: `The ways out in full, under "${heading}"`,
    url: docsUrlFor(section),
  };
}

/** What to do after a change in the `migration.ts` that stopped, and what to do instead when a database has finished it. `rerunOnlyIf`, here and below, is the condition of every step that runs the command again or prepares for it by a drop: an operation that ran before the stop would run a second time. */
function correctedOrGoAround(
  rerunOnlyIf: string | undefined,
  corrected = CORRECTED_MIGRATION_TS,
): readonly NextAction[] {
  return [
    runMigrationTs(corrected),
    ...under(rerunOnlyIf, [runCommandAgain('Once the corrected migration.ts has run')]),
    ...goAroundSteps(),
  ];
}

/** `change` of the contract source, and how it reaches the database. An application migration that stopped has to end at the new contract, so both ways need the change first, or the new migration stops at the same check. */
function changeContract(
  change: string,
  source: Exclude<OperationSource, 'extensionMigration'>,
  rerunOnlyIf: string | undefined,
): readonly NextAction[] {
  return source === 'contract'
    ? [
        edit(change),
        EMIT_CONTRACT,
        ...under(rerunOnlyIf, [runCommandAgain('Once the changed contract is emitted')]),
      ]
    : [
        edit(change),
        EMIT_CONTRACT,
        PLAN_AGAIN,
        ...goAroundSteps(
          'Once the contract has changed, and if a database has finished this migration or a later one',
        ),
      ];
}

function dropIndex(
  when: string,
  found: string,
  creates: string,
  unique: boolean,
  rerunOnlyIf: string | undefined,
): readonly NextAction[] {
  const first = unique
    ? `stop writes to the collection first, because nothing refuses repeated values until ${creates} is built; then `
    : '';
  return [
    ...under(rerunOnlyIf, [
      choice(`${when}, ${first}drop ${found}: the next run creates ${creates}`),
      runCommandAgain(`Once ${found} is dropped`),
    ]),
  ];
}

const REMOVE_ID_INDEX = 'Remove the index on only _id from the contract source';

/** For a `createIndex` on only `_id`, whose index MongoDB makes itself. */
export function idIndexSteps(
  source: OperationSource,
  inContract: boolean,
  rerunOnlyIf?: string,
): Advice {
  const steps =
    source === 'extensionMigration'
      ? askExtensionAuthor(rerunOnlyIf)
      : source === 'contract' || inContract
        ? changeContract(REMOVE_ID_INDEX, source, rerunOnlyIf)
        : [
            edit(
              'If no database has finished this migration, remove the createIndex call on only _id from its migration.ts',
            ),
            ...correctedOrGoAround(rerunOnlyIf),
          ];
  return adviceOfSteps([
    ...steps,
    waysOut('A MongoDB index to create is on only _id', 'a-mongodb-index-to-create-is-on-only-_id'),
  ]);
}

/** For an index `creates` that the database has under the name `found`. */
export function otherNameSteps(index: {
  readonly source: OperationSource;
  readonly found: string;
  readonly creates: string;
  readonly unique: boolean;
  readonly inContract: boolean;
  readonly wrongName: boolean;
  readonly droppedLater: boolean;
  readonly rerunOnlyIf?: string | undefined;
}): Advice {
  const { source, found, creates, unique, inContract, wrongName, droppedLater, rerunOnlyIf } =
    index;
  const steps =
    wrongName && source === 'extensionMigration'
      ? askExtensionAuthor(rerunOnlyIf)
      : wrongName && source === 'appMigration'
        ? [
            edit(
              droppedLater
                ? `If no database has finished this migration or a later one, give its createIndex call the name ${found}, and remove the later dropIndex call of ${found}`
                : `If no database has finished this migration, give its createIndex call the name ${found}`,
            ),
            ...correctedOrGoAround(
              rerunOnlyIf,
              droppedLater
                ? 'For each migration.ts that you corrected, of a migration that no database has finished'
                : undefined,
            ),
          ]
        : [
            ...dropIndex(`To have the index as ${creates}`, found, creates, unique, rerunOnlyIf),
            ...(source === 'extensionMigration' || inContract
              ? []
              : source === 'contract'
                ? changeContract(
                    `To keep ${found}, give the index that name in the contract source`,
                    source,
                    rerunOnlyIf,
                  )
                : [
                    edit(
                      `To keep ${found}, and if no database has finished this migration or a later one, give the index that name in the contract source`,
                    ),
                    EMIT_CONTRACT,
                    PLAN_AGAIN,
                  ]),
          ];
  return adviceOfSteps([
    ...steps,
    waysOut(
      'A MongoDB index to create exists under another name',
      'a-mongodb-index-to-create-exists-under-another-name',
    ),
  ]);
}

/** For an index `found` that MongoDB can hold beside `creates`, once the contract writes `fields` in the collation of `creates`. */
export function collationSteps(index: {
  readonly source: OperationSource;
  readonly found: string;
  readonly creates: string;
  readonly fields: string;
  readonly unique: boolean;
  readonly inContract: boolean;
  readonly asInContract: boolean;
  readonly rerunOnlyIf?: string | undefined;
}): Advice {
  const { source, found, creates, fields, unique, inContract, asInContract, rerunOnlyIf } = index;
  const both =
    source === 'extensionMigration'
      ? askExtensionAuthor(rerunOnlyIf)
      : changeContract(
          `${asInContract ? 'Write' : 'To keep both, write'} ${fields}, or the value you mean, in the collation of ${creates} in the contract source`,
          source,
          rerunOnlyIf,
        );
  const steps = asInContract
    ? both
    : [
        ...dropIndex(`If you need only ${creates}`, found, creates, unique, rerunOnlyIf),
        ...(inContract || source === 'extensionMigration' ? [] : both),
      ];
  return adviceOfSteps([
    ...steps,
    waysOut(
      'A MongoDB index exists with a collation that may be another one',
      'a-mongodb-index-exists-with-a-collation-that-may-be-another-one',
    ),
  ]);
}

function giveCreateIndexRight(database: string): NextAction {
  return choice(
    `Give the database user a role that includes createIndex on ${database}, such as readWrite, or have somebody else build the index`,
  );
}

function rightGiven(database: string): string {
  return `Once the user may create indexes on ${database}, or somebody else has built the index`;
}

/** For a user who may not create an index in `database`. */
export function createIndexRightSteps(database: string, rerunOnlyIf?: string): Advice {
  return adviceOfSteps([
    giveCreateIndexRight(database),
    ...under(rerunOnlyIf, [runCommandAgain(rightGiven(database))]),
  ]);
}

/** For a unique index that MongoDB can't build, because documents of `collection` hold the same value. `statements` are the `--backfill` flags that the planner accepts for the fields the documents lack. */
export function repeatedValuesSteps(stop: {
  readonly source: OperationSource;
  readonly collection: string;
  readonly statements: readonly string[];
  readonly rerunOnlyIf?: string | undefined;
}): Advice {
  const { source, collection, statements, rerunOnlyIf } = stop;
  const fields = statements.map((statement) => statement.replace('--backfill ', ''));
  const newlyRequired = `adds ${fields.join(' and ')} to a model that the contract had before, or makes ${fields.length === 1 ? 'it' : 'them'} required`;
  const backfills = `with ${statements.join(' ')}, with the --config of this command if it had one, which writes a slot to give each document its own value`;
  return adviceOfSteps([
    choice(
      `Give each document in collection ${collection} its own value of the indexed fields, or remove the documents that repeat one`,
    ),
    ...under(rerunOnlyIf, [runCommandAgain('Once no two documents hold the same value')]),
    ...(statements.length === 0 || source === 'extensionMigration'
      ? []
      : [
          source === 'appMigration'
            ? planAgain(
                `If this migration ${newlyRequired}, and no database has finished this migration or a later one, you can instead plan a new migration in its place with migration plan, from the contract at which the stopped one starts, ${backfills}`,
              )
            : choice(
                `If this change ${newlyRequired}, you can instead plan it with migration plan, ${backfills}`,
              ),
        ]),
  ]);
}

const REPAIR_VALUES = choice(
  'If the build of the index failed because documents hold the same value, repair these documents',
);

const VALUES_REPAIRED =
  'If no documents hold repeated values that made the build of the index fail';

/** For an index that is not finished, and that MongoDB refuses to finish for this run. */
export function unfinishedIndexSteps(
  state: 'gone' | 'missingOnShards' | 'building',
  lacksRightOn: string | undefined,
  rerunOnlyIf?: string,
): Advice {
  switch (state) {
    case 'gone':
      return adviceOfSteps(
        lacksRightOn === undefined
          ? [REPAIR_VALUES, ...under(rerunOnlyIf, [runCommandAgain(VALUES_REPAIRED)])]
          : [
              REPAIR_VALUES,
              giveCreateIndexRight(lacksRightOn),
              ...under(rerunOnlyIf, [
                runCommandAgain(
                  `${rightGiven(lacksRightOn)}, and no documents hold repeated values that made its build fail`,
                ),
              ]),
            ],
      );
    case 'missingOnShards':
      return adviceOfSteps([
        REPAIR_VALUES,
        choice(
          `${VALUES_REPAIRED}, ${lacksRightOn === undefined ? 'create' : `have a user who may create indexes on ${lacksRightOn} create`} the index in mongosh, connected to mongos, with the options it has on the other shards`,
        ),
        ...under(rerunOnlyIf, [runCommandAgain('Once every shard has the index')]),
      ]);
    case 'building':
      return adviceOfSteps([
        ...under(rerunOnlyIf, [runCommandAgain('Once the build of the index has ended')]),
      ]);
  }
}
