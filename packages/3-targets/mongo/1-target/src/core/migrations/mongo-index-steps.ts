import { docsUrlFor, type NextAction } from '@internal/utils/structured-error';
import {
  type Advice,
  ASK_EXTENSION_AUTHOR,
  adviceOfSteps,
  goAroundSteps,
  type OperationSource,
  runCommandAgain,
  runMigrationTs,
} from '../mongo-target-errors';

function choice(label: string): NextAction {
  return { kind: 'user-choice', label };
}

function edit(label: string): NextAction {
  return { kind: 'edit-file', label };
}

const EMIT_CONTRACT: NextAction = {
  kind: 'run-command',
  label: 'Once the contract source has changed, emit the contract',
  command: '{bin} contract emit',
};

/** Whoever plans again without looking at what the stopped migration has changed can lose data. */
const PLAN_AGAIN: NextAction = {
  kind: 'open-url',
  label:
    'Once the contract has changed, and if no database has applied this migration or a later one, plan a new migration in its place, but only after a look at what the stopped one has already changed in the database, which can rule this out',
  url: docsUrlFor('planning-a-stopped-mongodb-migration-again'),
};

/** The section of the error reference with every step, which are too many for a message. */
function waysOut(heading: string, section: string): NextAction {
  return {
    kind: 'open-url',
    label: `The ways out in full, under "${heading}"`,
    url: docsUrlFor(section),
  };
}

/** What to do after a change in the `migration.ts` that stopped, and what to do instead when a database has applied it. */
function correctedOrGoAround(run?: string): readonly NextAction[] {
  return [
    runMigrationTs(run),
    runCommandAgain('Once the corrected migration.ts has run'),
    ...goAroundSteps(),
  ];
}

/** `change` of the contract source, and how it reaches the database. An application migration that stopped has to end at the new contract, so both ways need the change first, or the new migration stops at the same check. */
function changeContract(
  change: string,
  source: Exclude<OperationSource, 'extensionMigration'>,
): readonly NextAction[] {
  return source === 'contract'
    ? [edit(change), EMIT_CONTRACT, runCommandAgain('Once the changed contract is emitted')]
    : [
        edit(change),
        EMIT_CONTRACT,
        PLAN_AGAIN,
        ...goAroundSteps(
          'Once the contract has changed, and if a database has applied this migration or a later one',
        ),
      ];
}

function dropIndex(
  when: string,
  found: string,
  creates: string,
  unique: boolean,
): readonly NextAction[] {
  const first = unique
    ? `stop writes to the collection first, because nothing refuses repeated values until ${creates} is built; then `
    : '';
  return [
    choice(`${when}, ${first}drop ${found}: the next run creates ${creates}`),
    runCommandAgain(`Once ${found} is dropped`),
  ];
}

const REMOVE_ID_INDEX = 'Remove the index on only _id from the contract source';

/** For a `createIndex` on only `_id`, whose index MongoDB makes itself. */
export function idIndexSteps(source: OperationSource, inContract: boolean): Advice {
  const steps =
    source === 'extensionMigration'
      ? ASK_EXTENSION_AUTHOR.nextActions
      : source === 'contract' || inContract
        ? changeContract(REMOVE_ID_INDEX, source)
        : [
            edit(
              'If no database has applied this migration, remove the createIndex call on only _id from its migration.ts',
            ),
            ...correctedOrGoAround(),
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
}): Advice {
  const { source, found, creates, unique, inContract, wrongName, droppedLater } = index;
  const steps =
    wrongName && source === 'extensionMigration'
      ? ASK_EXTENSION_AUTHOR.nextActions
      : wrongName && source === 'appMigration'
        ? [
            edit(
              droppedLater
                ? `If no database has applied this migration or a later one, give its createIndex call the name ${found}, and remove the later dropIndex call of ${found}`
                : `If no database has applied this migration, give its createIndex call the name ${found}`,
            ),
            ...correctedOrGoAround(droppedLater ? 'run each file you changed again' : undefined),
          ]
        : [
            ...dropIndex(`To have the index as ${creates}`, found, creates, unique),
            ...(source === 'extensionMigration' || inContract
              ? []
              : source === 'contract'
                ? changeContract(
                    `To keep ${found}, give the index that name in the contract source`,
                    source,
                  )
                : [
                    edit(
                      `To keep ${found}, and if no database has applied this migration or a later one, give the index that name in the contract source`,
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
}): Advice {
  const { source, found, creates, fields, unique, inContract, asInContract } = index;
  const both =
    source === 'extensionMigration'
      ? ASK_EXTENSION_AUTHOR.nextActions
      : changeContract(
          `${asInContract ? 'Write' : 'To keep both, write'} ${fields}, or the value you mean, in the collation of ${creates} in the contract source`,
          source,
        );
  const steps = asInContract
    ? both
    : [
        ...dropIndex(`If you need only ${creates}`, found, creates, unique),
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
export function createIndexRightSteps(database: string): Advice {
  return adviceOfSteps([giveCreateIndexRight(database), runCommandAgain(rightGiven(database))]);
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
): Advice {
  switch (state) {
    case 'gone':
      return adviceOfSteps(
        lacksRightOn === undefined
          ? [REPAIR_VALUES, runCommandAgain(VALUES_REPAIRED)]
          : [
              REPAIR_VALUES,
              giveCreateIndexRight(lacksRightOn),
              runCommandAgain(
                `${rightGiven(lacksRightOn)}, and no documents hold repeated values that made its build fail`,
              ),
            ],
      );
    case 'missingOnShards':
      return adviceOfSteps([
        REPAIR_VALUES,
        choice(
          `${VALUES_REPAIRED}, create the index in mongosh, connected to mongos, with the options it has on the other shards`,
        ),
        runCommandAgain('Once every shard has the index'),
      ]);
    case 'building':
      return adviceOfSteps([runCommandAgain('Once the build of the index has ended')]);
  }
}
