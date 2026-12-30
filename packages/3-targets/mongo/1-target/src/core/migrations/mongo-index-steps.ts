import { docsUrlFor, type NextAction } from '@internal/utils/structured-error';
import {
  type Advice,
  ASK_EXTENSION_AUTHOR,
  adviceOfSteps,
  goAroundSteps,
  type OperationSource,
  runMigrationTs,
} from '../mongo-target-errors';

function choice(label: string): NextAction {
  return { kind: 'user-choice', label };
}

function edit(label: string): NextAction {
  return { kind: 'edit-file', label };
}

function emitContract(then = ''): NextAction {
  return {
    kind: 'run-command',
    label: `Once the contract source has changed, emit the contract${then}`,
    command: '{bin} contract emit',
  };
}

const THEN_RUN_AGAIN = ', and then run the command again';

/** Whoever plans again without looking at what the stopped migration has changed can lose data, so the step names the section that says how. */
const PLAN_AGAIN = choice(
  'Once the contract has changed, and if no database has applied this migration or a later one, plan it again by the steps under "Planning a stopped MongoDB migration again" in the error reference',
);

const GO_AROUND = goAroundSteps('MIGRATION.INVALID_OPERATION_ENTRY');

/** The section of the error reference with every step, which are too many for a message. */
function everyStep(heading: string): NextAction {
  return {
    kind: 'open-url',
    label: `Every step is under "${heading}" in the error reference`,
    url: docsUrlFor('MIGRATION.PRECHECK_FAILED'),
  };
}

/** `change` of the contract source, and how it reaches the database. An application migration that stopped has to end at the new contract, so both ways need the change first, or the new migration stops at the same check. */
function changeContract(
  change: string,
  source: Exclude<OperationSource, 'extensionMigration'>,
): readonly NextAction[] {
  return source === 'contract'
    ? [edit(change), emitContract(THEN_RUN_AGAIN)]
    : [
        edit(change),
        emitContract(),
        PLAN_AGAIN,
        ...goAroundSteps(
          'MIGRATION.INVALID_OPERATION_ENTRY',
          'Once the contract has changed, and if a database has applied this migration or a later one',
        ),
      ];
}

function dropIndex(when: string, found: string, creates: string, unique: boolean): NextAction {
  const first = unique
    ? `stop writes to the collection first, because nothing refuses repeated values until ${creates} is built; then `
    : '';
  return choice(
    `${when}, ${first}drop ${found}, and run the command again, which creates ${creates}`,
  );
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
            runMigrationTs(`run the file again${THEN_RUN_AGAIN}`),
            ...GO_AROUND,
          ];
  return adviceOfSteps([...steps, everyStep('A MongoDB index to create is on only _id')]);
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
            runMigrationTs(
              `run ${droppedLater ? 'each file you changed' : 'the file'} again${THEN_RUN_AGAIN}`,
            ),
            ...GO_AROUND,
          ]
        : [
            dropIndex(`To have the index as ${creates}`, found, creates, unique),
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
                    emitContract(),
                    PLAN_AGAIN,
                  ]),
          ];
  return adviceOfSteps([
    ...steps,
    everyStep('A MongoDB index to create exists under another name'),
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
        dropIndex(`If you need only ${creates}`, found, creates, unique),
        ...(inContract || source === 'extensionMigration' ? [] : both),
      ];
  return adviceOfSteps([
    ...steps,
    everyStep('A MongoDB index exists with a collation that may be another one'),
  ]);
}

function giveCreateIndexRight(database: string): string {
  return `give the database user a role that includes createIndex on ${database}, such as readWrite, or have somebody else build the index; then run the command again`;
}

/** For a user who may not create an index in `database`. */
export function createIndexRightSteps(database: string): Advice {
  const label = giveCreateIndexRight(database);
  return adviceOfSteps([choice(`${label.charAt(0).toUpperCase()}${label.slice(1)}`)]);
}

function onceRepaired(step: string): Advice {
  return adviceOfSteps([
    choice(
      `First repair the documents that hold the same value, if the build of the index failed because of them; then ${step}`,
    ),
  ]);
}

/** For an index that is not finished, and that MongoDB refuses to finish for this run. */
export function unfinishedIndexSteps(
  state: 'gone' | 'missingOnShards' | 'building',
  lacksRightOn: string | undefined,
): Advice {
  switch (state) {
    case 'gone':
      return onceRepaired(
        lacksRightOn === undefined
          ? 'run the command again, which creates the index'
          : giveCreateIndexRight(lacksRightOn),
      );
    case 'missingOnShards':
      return onceRepaired(
        'create the index in mongosh, connected to mongos, with the options it has on the other shards; then run the command again',
      );
    case 'building':
      return adviceOfSteps([choice('Run the command again when the build has ended')]);
  }
}
