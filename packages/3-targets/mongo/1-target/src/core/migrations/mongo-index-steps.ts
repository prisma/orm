import {
  docsUrlFor,
  type NextAction,
  type StructuredError,
} from '@internal/utils/structured-error';

/** What to do about a failure, as prose and as steps. */
export interface Advice {
  readonly fix: string;
  readonly nextActions: readonly NextAction[];
}

/**
 * What advice can ask the user to change for an operation: the `migration.ts` of an application
 * migration on disk; nothing in this project for an extension's migration, whose operations come
 * from its package; or the contract, for an operation planned from it with no migration directory,
 * as under `db update` and `db init`.
 */
export type OperationSource = 'appMigration' | 'extensionMigration' | 'contract';

function adviceOf(steps: readonly NextAction[]): Advice {
  return {
    fix: steps
      .map(
        ({ label, reason, url }) =>
          `${label}${url === undefined ? '' : `: ${url}`}.${reason === undefined ? '' : ` ${reason}`}`,
      )
      .join(' '),
    nextActions: steps,
  };
}

/** The steps a failure carries, to put them on another one made from it. */
export function carriedAdvice({ fix, nextActions }: StructuredError): Advice | undefined {
  return fix === undefined || nextActions === undefined ? undefined : { fix, nextActions };
}

function choice(label: string, reason?: string): NextAction {
  return { kind: 'user-choice', label, ...(reason === undefined ? {} : { reason }) };
}

function edit(label: string): NextAction {
  return { kind: 'edit-file', label };
}

const GO_AROUND = choice(
  'If a database has applied it, leave its files as they are, and write a new migration that goes around it',
);

/** After a change of the contract source: an application migration that stopped has to end at the new contract. Both ways need the change first, or the new migration stops at the same check. */
const NEW_CONTRACT_WAYS = [
  choice('Then, if no database has applied this migration or a later one, plan it again'),
  choice(
    'If a database has applied it or a later one, leave its files as they are, and write a new migration that goes around it',
  ),
];

const ASK_EXTENSION_AUTHOR = choice(
  'Ask the author of the extension for a release with a migration that goes around this one',
  'This migration belongs to an extension, so leave its files as they are.',
);

/** The section of the error reference with every step, which are too many for a message. */
function everyStep(heading: string): NextAction {
  return {
    kind: 'open-url',
    label: `Every step is under "${heading}" in the error reference`,
    url: docsUrlFor('MIGRATION.PRECHECK_FAILED'),
  };
}

/** `change` of the contract source, and how it reaches the database. */
function changeContract(
  change: string,
  source: Exclude<OperationSource, 'extensionMigration'>,
): readonly NextAction[] {
  return source === 'contract'
    ? [edit(`${change}, run contract emit, and run the command again`)]
    : [edit(`${change}, and run contract emit`), ...NEW_CONTRACT_WAYS];
}

function dropIndex(drop: string, creates: string, unique: boolean): NextAction {
  return choice(
    `${drop}, and run the command again, which creates ${creates}`,
    unique
      ? `Nothing refuses repeated values until ${creates} is built, so stop writes to the collection first.`
      : undefined,
  );
}

const REMOVE_ID_INDEX = 'Remove this index from the contract source';

/** For a `createIndex` on only `_id`, whose index MongoDB makes itself. */
export function idIndexSteps(source: OperationSource, inContract: boolean): Advice {
  const steps =
    source === 'extensionMigration'
      ? [ASK_EXTENSION_AUTHOR]
      : source === 'contract' || inContract
        ? changeContract(REMOVE_ID_INDEX, source)
        : [
            edit(
              'If no database has applied this migration, remove the createIndex call from its migration.ts, run that file with node, and run the command again',
            ),
            GO_AROUND,
          ];
  return adviceOf([...steps, everyStep('A MongoDB index to create is on only _id')]);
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
  const keep = `Or keep ${found}: give the index that name in the contract source`;
  const steps =
    wrongName && source === 'extensionMigration'
      ? [ASK_EXTENSION_AUTHOR]
      : wrongName && source === 'appMigration'
        ? [
            edit(
              `If no database has applied this migration, give its createIndex call the name ${found}${droppedLater ? `, remove the later dropIndex call of ${found}` : ''}, run each file you changed with node, and run the command again`,
            ),
            GO_AROUND,
          ]
        : [
            dropIndex(`Drop ${found}`, creates, unique),
            ...(source === 'extensionMigration' || inContract
              ? []
              : [
                  source === 'contract'
                    ? edit(`${keep}, run contract emit, and run the command again`)
                    : choice(
                        `${keep}, run contract emit, and plan this migration again, but only if no database has applied it or a later one`,
                      ),
                ]),
          ];
  return adviceOf([...steps, everyStep('A MongoDB index to create exists under another name')]);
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
      ? [ASK_EXTENSION_AUTHOR]
      : changeContract(
          `${asInContract ? 'Write' : 'Or keep both: write'} ${fields}, or the value you mean, in the collation of ${creates} in the contract source`,
          source,
        );
  const steps = asInContract
    ? both
    : [
        dropIndex(`If you need only ${creates}, drop ${found}`, creates, unique),
        ...(inContract || source === 'extensionMigration' ? [] : both),
      ];
  return adviceOf([
    ...steps,
    everyStep('A MongoDB index exists with a collation that may be another one'),
  ]);
}

/** For a user who may not create an index in `database`. */
export function createIndexRightSteps(database: string): Advice {
  return adviceOf([
    choice(
      `Give the database user a role that includes createIndex on ${database}, or have somebody else build the index; then run the command again`,
      'The built-in role readWrite includes it.',
    ),
  ]);
}

const REPAIR_VALUES = choice(
  'If its build failed because documents hold the same value, repair them first',
);

/** For an index that is not finished, and that MongoDB refuses to finish for this run. */
export function unfinishedIndexSteps(
  state: 'gone' | 'missingOnShards' | 'building',
  lacksRightOn: string | undefined,
): Advice {
  switch (state) {
    case 'gone':
      return adviceOf([
        REPAIR_VALUES,
        ...(lacksRightOn === undefined
          ? [choice('Run the command again, which creates the index')]
          : createIndexRightSteps(lacksRightOn).nextActions),
      ]);
    case 'missingOnShards':
      return adviceOf([
        REPAIR_VALUES,
        choice(
          'Create the index in mongosh, connected to mongos, with the options it has on the other shards; then run the command again',
        ),
      ]);
    case 'building':
      return adviceOf([choice('Run the command again when the build has ended')]);
  }
}
