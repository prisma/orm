import { docsUrlFor } from '@internal/utils/structured-error';
import { describe, expect, it } from 'vitest';
import {
  type Advice,
  collationSteps,
  createIndexRightSteps,
  idIndexSteps,
  otherNameSteps,
  unfinishedIndexSteps,
} from '../src/core/migrations/mongo-index-steps';

const labels = ({ nextActions }: Advice) => nextActions.map(({ label }) => label);
const goAround =
  'If a database has applied it, leave its files as they are, and write a new migration that goes around it';
const plannedAnew = [
  'Then, if no database has applied this migration or a later one, plan it again',
  'If a database has applied it or a later one, leave its files as they are, and write a new migration that goes around it',
];
const askAuthor =
  'Ask the author of the extension for a release with a migration that goes around this one';
const everyStep = (heading: string) => `Every step is under "${heading}" in the error reference`;

describe('the steps for an index to create that exists under another name', () => {
  const all = everyStep('A MongoDB index to create exists under another name');
  const drop = 'Drop by_email, and run the command again, which creates email_1';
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
          label: drop,
          reason:
            'Nothing refuses repeated values until email_1 is built, so stop writes to the collection first.',
        },
        { kind: 'open-url', label: all, url: docsUrlFor('MIGRATION.PRECHECK_FAILED') },
      ],
      fix: `${drop}. Nothing refuses repeated values until email_1 is built, so stop writes to the collection first. ${all}: ${docsUrlFor('MIGRATION.PRECHECK_FAILED')}.`,
    });
  });

  it.each([
    {
      when: 'an application migration creates it',
      change: {},
      steps: [
        drop,
        'Or keep by_email: give the index that name in the contract source, run contract emit, and plan this migration again, but only if no database has applied it or a later one',
      ],
    },
    {
      when: 'db update creates it',
      change: { source: 'contract' },
      steps: [
        drop,
        'Or keep by_email: give the index that name in the contract source, run contract emit, and run the command again',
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
        'If no database has applied this migration, give its createIndex call the name by_email, run each file you changed with node, and run the command again',
        goAround,
      ],
    },
    {
      when: 'the call has the wrong name and a later call drops the index',
      change: { inContract: true, wrongName: true, droppedLater: true },
      steps: [
        'If no database has applied this migration, give its createIndex call the name by_email, remove the later dropIndex call of by_email, run each file you changed with node, and run the command again',
        goAround,
      ],
    },
    {
      when: "the call of an extension's migration has the wrong name",
      change: { source: 'extensionMigration', inContract: true, wrongName: true },
      steps: [askAuthor],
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
      steps: [drop, `Or keep both: write ${write}, and run contract emit`, ...plannedAnew],
    },
    {
      when: 'db update creates it',
      change: { source: 'contract' },
      steps: [drop, `Or keep both: write ${write}, run contract emit, and run the command again`],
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
      steps: [`Write ${write}, and run contract emit`, ...plannedAnew],
    },
    {
      when: "the contract has both, for an extension's migration",
      change: { source: 'extensionMigration', inContract: true, asInContract: true },
      steps: [askAuthor],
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
      steps: ['Remove this index from the contract source, and run contract emit', ...plannedAnew],
    },
    {
      source: 'appMigration',
      inContract: false,
      steps: [
        'If no database has applied this migration, remove the createIndex call from its migration.ts, run that file with node, and run the command again',
        goAround,
      ],
    },
    { source: 'extensionMigration', inContract: true, steps: [askAuthor] },
    {
      source: 'contract',
      inContract: true,
      steps: [
        'Remove this index from the contract source, run contract emit, and run the command again',
      ],
    },
  ] as const)('fit for $source, in the contract: $inContract', ({ source, inContract, steps }) => {
    expect(labels(idIndexSteps(source, inContract))).toEqual([...steps, all]);
  });
});

describe('the steps for an index that is not finished', () => {
  const right =
    'Give the database user a role that includes createIndex on database shop, or have somebody else build the index; then run the command again';
  const repair = 'If its build failed because documents hold the same value, repair them first';

  it.each([
    {
      state: 'gone',
      lacks: undefined,
      steps: [repair, 'Run the command again, which creates the index'],
    },
    { state: 'gone', lacks: 'database shop', steps: [repair, right] },
    {
      state: 'missingOnShards',
      lacks: undefined,
      steps: [
        repair,
        'Create the index in mongosh, connected to mongos, with the options it has on the other shards; then run the command again',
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
