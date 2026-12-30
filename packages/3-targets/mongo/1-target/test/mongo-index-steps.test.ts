import { docsUrlFor } from '@internal/utils/structured-error';
import { describe, expect, it } from 'vitest';
import {
  collationSteps,
  createIndexRightSteps,
  idIndexSteps,
  otherNameSteps,
  unfinishedIndexSteps,
} from '../src/core/migrations/mongo-index-steps';
import type { Advice } from '../src/core/mongo-target-errors';

const labels = ({ nextActions }: Advice) => nextActions.map(({ label }) => label);
const goAroundWays = 'The steps for going around a migration';
const goAround = [
  'If a database has applied this migration, leave its files as they are, and write a new migration that goes around it',
  goAroundWays,
];
const emit = 'Once the contract source has changed, emit the contract';
const emitAndRun = `${emit}, and then run the command again`;
const planAgain =
  'Once the contract has changed, and if no database has applied this migration or a later one, plan it again by the steps under "Planning a stopped MongoDB migration again" in the error reference';
const plannedAnew = [
  emit,
  planAgain,
  'Once the contract has changed, and if a database has applied this migration or a later one, leave its files as they are, and write a new migration that goes around it',
  goAroundWays,
];
const runFile = (file: string) =>
  `Once you have corrected migration.ts, which is right only if no database has applied the migration, run ${file} again, and then run the command again`;
const askAuthor = [
  'This migration belongs to an extension, so leave its files as they are, and ask the author of the extension for a release with a migration that goes around this one',
  'Once the extension has a release that goes around this migration, install that release',
  'Once a release that goes around this migration is installed, write its new migration into your project, and then run the command again',
];
const everyStep = (heading: string) => `Every step is under "${heading}" in the error reference`;

describe('the steps for an index to create that exists under another name', () => {
  const all = everyStep('A MongoDB index to create exists under another name');
  const drop =
    'To have the index as email_1, drop by_email, and run the command again, which creates email_1';
  const dropUnique =
    'To have the index as email_1, stop writes to the collection first, because nothing refuses repeated values until email_1 is built; then drop by_email, and run the command again, which creates email_1';
  const stop = {
    source: 'appMigration',
    found: 'by_email',
    creates: 'email_1',
    unique: false,
    inContract: false,
    wrongName: false,
    droppedLater: false,
  } as const;

  it('are typed, and the same in the prose', () => {
    expect(otherNameSteps({ ...stop, unique: true, inContract: true })).toEqual({
      nextActions: [
        {
          kind: 'user-choice',
          label: dropUnique,
        },
        { kind: 'open-url', label: all, url: docsUrlFor('MIGRATION.PRECHECK_FAILED') },
      ],
      fix: `${dropUnique}. ${all}: ${docsUrlFor('MIGRATION.PRECHECK_FAILED')}.`,
    });
  });

  it.each([
    {
      when: 'an application migration creates it',
      change: {},
      steps: [
        drop,
        'To keep by_email, and if no database has applied this migration or a later one, give the index that name in the contract source',
        emit,
        planAgain,
      ],
    },
    {
      when: 'db update creates it',
      change: { source: 'contract' },
      steps: [
        drop,
        'To keep by_email, give the index that name in the contract source',
        emitAndRun,
      ],
    },
    {
      when: "an extension's migration creates it",
      change: { source: 'extensionMigration' },
      steps: [drop],
    },
    {
      when: 'the contract has another index of that name',
      change: { inContract: true },
      steps: [drop],
    },
    {
      when: 'the call has the wrong name',
      change: { inContract: true, wrongName: true },
      steps: [
        'If no database has applied this migration, give its createIndex call the name by_email',
        runFile('the file'),
        ...goAround,
      ],
    },
    {
      when: 'the call has the wrong name and a later call drops the index',
      change: { inContract: true, wrongName: true, droppedLater: true },
      steps: [
        'If no database has applied this migration or a later one, give its createIndex call the name by_email, and remove the later dropIndex call of by_email',
        runFile('each file you changed'),
        ...goAround,
      ],
    },
    {
      when: "the call of an extension's migration has the wrong name",
      change: { source: 'extensionMigration', inContract: true, wrongName: true },
      steps: askAuthor,
    },
  ] as const)('fit when $when', ({ change, steps }) => {
    expect(labels(otherNameSteps({ ...stop, ...change }))).toEqual([...steps, all]);
  });
});

describe('the steps for an index with a collation that may be another one', () => {
  const all = everyStep('A MongoDB index exists with a collation that may be another one');
  const drop =
    'If you need only exact, drop any_case, and run the command again, which creates exact';
  const write =
    'strength: 3, or the value you mean, in the collation of exact in the contract source';
  const stop = {
    source: 'appMigration',
    found: 'any_case',
    creates: 'exact',
    fields: 'strength: 3',
    unique: false,
    inContract: false,
    asInContract: false,
  } as const;

  it.each([
    {
      when: 'an application migration creates it',
      change: {},
      steps: [drop, `To keep both, write ${write}`, ...plannedAnew],
    },
    {
      when: 'db update creates it',
      change: { source: 'contract' },
      steps: [drop, `To keep both, write ${write}`, emitAndRun],
    },
    {
      when: "an extension's migration creates it",
      change: { source: 'extensionMigration' },
      steps: [drop],
    },
    {
      when: 'the contract has another index of that name',
      change: { inContract: true },
      steps: [drop],
    },
    {
      when: 'the contract has both',
      change: { inContract: true, asInContract: true },
      steps: [`Write ${write}`, ...plannedAnew],
    },
    {
      when: "the contract has both, for an extension's migration",
      change: { source: 'extensionMigration', inContract: true, asInContract: true },
      steps: askAuthor,
    },
  ] as const)('fit when $when', ({ change, steps }) => {
    expect(labels(collationSteps({ ...stop, ...change }))).toEqual([...steps, all]);
  });
});

describe('the steps for an index on only _id', () => {
  const all = everyStep('A MongoDB index to create is on only _id');

  it.each([
    {
      source: 'appMigration',
      inContract: true,
      steps: ['Remove the index on only _id from the contract source', ...plannedAnew],
    },
    {
      source: 'appMigration',
      inContract: false,
      steps: [
        'If no database has applied this migration, remove the createIndex call on only _id from its migration.ts',
        runFile('the file'),
        ...goAround,
      ],
    },
    { source: 'extensionMigration', inContract: true, steps: askAuthor },
    {
      source: 'contract',
      inContract: true,
      steps: ['Remove the index on only _id from the contract source', emitAndRun],
    },
  ] as const)('fit for $source, in the contract: $inContract', ({ source, inContract, steps }) => {
    expect(labels(idIndexSteps(source, inContract))).toEqual([...steps, all]);
  });
});

describe('the steps for an index that is not finished', () => {
  const right =
    'Give the database user a role that includes createIndex on database shop, such as readWrite, or have somebody else build the index; then run the command again';
  const repairFirst =
    'First repair the documents that hold the same value, if the build of the index failed because of them; then';

  it('hold no warning in a reason, which the terminal does not print', () => {
    const unique = { source: 'appMigration', unique: true, inContract: false } as const;
    const advised = [
      otherNameSteps({
        ...unique,
        found: 'a',
        creates: 'b',
        wrongName: false,
        droppedLater: false,
      }),
      collationSteps({ ...unique, found: 'a', creates: 'b', fields: 'c', asInContract: false }),
    ];

    expect(
      advised.map((advice) => ({
        warned: labels(advice).filter((label) => label.includes('stop writes')).length,
        reasons: advice.nextActions.filter(({ reason }) => reason !== undefined),
      })),
    ).toEqual([
      { warned: 1, reasons: [] },
      { warned: 1, reasons: [] },
    ]);
  });

  it.each([
    {
      state: 'gone',
      lacks: undefined,
      steps: [`${repairFirst} run the command again, which creates the index`],
    },
    {
      state: 'gone',
      lacks: 'database shop',
      steps: [`${repairFirst} ${right.replace('Give', 'give')}`],
    },
    {
      state: 'missingOnShards',
      lacks: undefined,
      steps: [
        `${repairFirst} create the index in mongosh, connected to mongos, with the options it has on the other shards; then run the command again`,
      ],
    },
    {
      state: 'building',
      lacks: 'database shop',
      steps: ['Run the command again when the build has ended'],
    },
  ] as const)(
    'fit when it is $state and the user lacks the right on: $lacks',
    ({ state, lacks, steps }) => {
      expect(labels(unfinishedIndexSteps(state, lacks))).toEqual(steps);
    },
  );

  it('name the right a user lacks to create one', () => {
    expect(labels(createIndexRightSteps('database shop'))).toEqual([right]);
  });
});
