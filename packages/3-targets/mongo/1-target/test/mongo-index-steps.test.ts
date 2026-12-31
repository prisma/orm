import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { docsUrlFor } from '@internal/utils/structured-error';
import { describe, expect, it } from 'vitest';
import {
  collationSteps,
  createIndexRightSteps,
  idIndexSteps,
  otherNameSteps,
  repeatedValuesSteps,
  unfinishedIndexSteps,
} from '../src/core/migrations/mongo-index-steps';
import type { Advice } from '../src/core/mongo-target-errors';

const labels = ({ nextActions }: Advice) => nextActions.map(({ label }) => label);
const goAroundWays =
  'If a database has finished the migration, follow the steps for going around it';
const runAgain = (when: string) => `${when}, run the command again`;
const goAround = [
  'If a database has finished the migration, leave its files as they are, and write a new migration that goes around it',
  goAroundWays,
];
const emit =
  'After you changed the contract source, run contract emit, with the --config of this command if it had one';
const emitAndRun = [emit, runAgain('Once the changed contract is emitted')];
const planAgain =
  'Once the contract has changed, and if no database has finished this migration or a later one, plan a new migration in its place, but only after a look at what the stopped one has already changed in every database where it stopped, which can rule this out, above all if that one has renamed documents into a collection that the new migration would drop';
const plannedAnew = [
  emit,
  planAgain,
  'Once the contract has changed, and if a database has finished this migration or a later one, leave its files as they are, and write a new migration that goes around it',
  'Once the contract has changed, and if a database has finished this migration or a later one, follow the steps for going around it',
];
const ranAgain = runAgain('Once the corrected migration.ts has run');
const runFile = [
  'After you corrected the migration.ts of a migration that no database has finished, run the file, which writes ops.json again',
  ranAgain,
];
const runFiles = [
  'For each migration.ts that you corrected, of a migration that no database has finished, run the file, which writes ops.json again',
  ranAgain,
];
const askAuthor = [
  'This migration belongs to an extension, so leave its files as they are, and ask the author of the extension for a release with a migration that goes around this one',
  'Once the extension has a release that goes around this migration, install that release',
  'Once a release that goes around this migration is installed, run contract emit, with the --config of this command if it had one, which writes its new migration into your project',
  runAgain('Once the new migration of the extension is in your project'),
];
const everyStep = (heading: string) => `The ways out in full, under "${heading}"`;

describe('the steps for an index to create that exists under another name', () => {
  const all = everyStep('A MongoDB index to create exists under another name');
  const dropped = runAgain('Once by_email is dropped');
  const drop = [
    'To have the index as email_1, drop by_email: the next run creates email_1',
    dropped,
  ];
  const dropUnique =
    'To have the index as email_1, stop writes to the collection first, because nothing refuses repeated values until email_1 is built; then drop by_email: the next run creates email_1';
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
        { kind: 'user-choice', label: dropped },
        {
          kind: 'open-url',
          label: all,
          url: docsUrlFor('a-mongodb-index-to-create-exists-under-another-name'),
        },
      ],
      fix: `${dropUnique}. ${dropped}. ${all}: ${docsUrlFor('a-mongodb-index-to-create-exists-under-another-name')}.`,
    });
  });

  it.each([
    {
      when: 'an application migration creates it',
      change: {},
      steps: [
        ...drop,
        'To keep by_email, and if no database has finished this migration or a later one, give the index that name in the contract source',
        emit,
        planAgain,
      ],
    },
    {
      when: 'db update creates it',
      change: { source: 'contract' },
      steps: [
        ...drop,
        'To keep by_email, give the index that name in the contract source',
        ...emitAndRun,
      ],
    },
    {
      when: "an extension's migration creates it",
      change: { source: 'extensionMigration' },
      steps: drop,
    },
    {
      when: 'the contract has another index of that name',
      change: { inContract: true },
      steps: drop,
    },
    {
      when: 'the call has the wrong name',
      change: { inContract: true, wrongName: true },
      steps: [
        'If no database has finished this migration, give its createIndex call the name by_email',
        ...runFile,
        ...goAround,
      ],
    },
    {
      when: 'the call has the wrong name and a later call drops the index',
      change: { inContract: true, wrongName: true, droppedLater: true },
      steps: [
        'If no database has finished this migration or a later one, give its createIndex call the name by_email, and remove the later dropIndex call of by_email',
        ...runFiles,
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
  const drop = [
    'If you need only exact, drop any_case: the next run creates exact',
    runAgain('Once any_case is dropped'),
  ];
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
      steps: [...drop, `To keep both, write ${write}`, ...plannedAnew],
    },
    {
      when: 'db update creates it',
      change: { source: 'contract' },
      steps: [...drop, `To keep both, write ${write}`, ...emitAndRun],
    },
    {
      when: "an extension's migration creates it",
      change: { source: 'extensionMigration' },
      steps: drop,
    },
    {
      when: 'the contract has another index of that name',
      change: { inContract: true },
      steps: drop,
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
        'If no database has finished this migration, remove the createIndex call on only _id from its migration.ts',
        ...runFile,
        ...goAround,
      ],
    },
    { source: 'extensionMigration', inContract: true, steps: askAuthor },
    {
      source: 'contract',
      inContract: true,
      steps: ['Remove the index on only _id from the contract source', ...emitAndRun],
    },
  ] as const)('fit for $source, in the contract: $inContract', ({ source, inContract, steps }) => {
    expect(labels(idIndexSteps(source, inContract))).toEqual([...steps, all]);
  });
});

describe('the steps for an index that is not finished', () => {
  const right =
    'Give the database user a role that includes createIndex on database shop, such as readWrite, or have somebody else build the index';
  const repair =
    'If the build of the index failed because documents hold the same value, repair these documents';
  const repaired = 'If no documents hold repeated values that made the build of the index fail';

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
      steps: [repair, runAgain(repaired)],
    },
    {
      state: 'gone',
      lacks: 'database shop',
      steps: [
        repair,
        right,
        runAgain(
          'Once the user may create indexes on database shop, or somebody else has built the index, and no documents hold repeated values that made its build fail',
        ),
      ],
    },
    {
      state: 'missingOnShards',
      lacks: undefined,
      steps: [
        repair,
        `${repaired}, create the index in mongosh, connected to mongos, with the options it has on the other shards`,
        runAgain('Once every shard has the index'),
      ],
    },
    {
      state: 'missingOnShards',
      lacks: 'database shop',
      steps: [
        repair,
        `${repaired}, have a user who may create indexes on database shop create the index in mongosh, connected to mongos, with the options it has on the other shards`,
        runAgain('Once every shard has the index'),
      ],
    },
    {
      state: 'building',
      lacks: 'database shop',
      steps: [runAgain('Once the build of the index has ended')],
    },
  ] as const)(
    'fit when it is $state and the user lacks the right on: $lacks',
    ({ state, lacks, steps }) => {
      expect(labels(unfinishedIndexSteps(state, lacks))).toEqual(steps);
    },
  );

  it('name the right a user lacks to create one', () => {
    expect(labels(createIndexRightSteps('database shop'))).toEqual([
      right,
      runAgain(
        'Once the user may create indexes on database shop, or somebody else has built the index',
      ),
    ]);
  });
});

describe('the steps for a unique index that repeated values keep from being built', () => {
  const values =
    'Give each document in collection users its own value of the indexed fields, or remove the documents that repeat one';
  const again = runAgain('Once no two documents hold the same value');
  const statements = ['--backfill User.code'];

  it.each([
    { source: 'extensionMigration', statements, steps: [values, again] },
    { source: 'appMigration', statements: [], steps: [values, again] },
    {
      source: 'appMigration',
      statements,
      steps: [
        values,
        again,
        'If this migration adds User.code to a model that the contract had before, or makes it required, and no database has finished this migration or a later one, you can instead plan a new migration in its place with migration plan, from the contract at which the stopped one starts, with --backfill User.code, with the --config of this command if it had one, which writes a slot to give each document its own value, but only after a look at what the stopped one has already changed in every database where it stopped, which can rule this out, above all if that one has renamed documents into a collection that the new migration would drop',
      ],
    },
    {
      source: 'contract',
      statements,
      steps: [
        values,
        again,
        'If this change adds User.code to a model that the contract had before, or makes it required, you can instead plan it with migration plan, with --backfill User.code, with the --config of this command if it had one, which writes a slot to give each document its own value',
      ],
    },
  ] as const)('fit for $source with $statements', ({ source, statements, steps }) => {
    const { nextActions } = repeatedValuesSteps({ source, collection: 'users', statements });

    expect(nextActions.map(({ label }) => label)).toEqual(steps);
    expect(nextActions.flatMap(({ url }) => url ?? [])).toEqual(
      source === 'appMigration' && statements.length > 0
        ? [docsUrlFor('planning-a-stopped-mongodb-migration-again')]
        : [],
    );
  });
});

describe('every step', () => {
  const contract = { source: 'contract', found: 'a', creates: 'b', unique: true } as const;
  const app = { ...contract, source: 'appMigration' } as const;
  const names = { inContract: false, wrongName: false, droppedLater: false };
  const collations = { fields: 'strength: 3', inContract: false, asInContract: false };
  const all = [
    idIndexSteps('contract', true),
    idIndexSteps('appMigration', true),
    idIndexSteps('appMigration', false),
    idIndexSteps('extensionMigration', false),
    otherNameSteps({ ...contract, ...names }),
    otherNameSteps({ ...app, ...names }),
    otherNameSteps({ ...app, ...names, wrongName: true }),
    collationSteps({ ...contract, ...collations }),
    collationSteps({ ...app, ...collations }),
    createIndexRightSteps('database shop'),
    repeatedValuesSteps({
      source: 'appMigration',
      collection: 'users',
      statements: ['--backfill User.code'],
    }),
    unfinishedIndexSteps('gone', undefined),
    unfinishedIndexSteps('gone', 'database shop'),
    unfinishedIndexSteps('missingOnShards', undefined),
    unfinishedIndexSteps('building', undefined),
  ].flatMap(({ nextActions }) => nextActions);

  it('that says to run the command again says nothing else', () => {
    const again = all.filter(({ label }) => label.includes('run the command again'));

    expect(again.length).toBeGreaterThan(0);
    for (const { label } of again) {
      expect(label).toMatch(/^(Once|If) [^;]*, run the command again$/);
    }
  });

  it('that opens a section of the error reference opens one that exists', () => {
    const reference = readFileSync(
      fileURLToPath(new URL('../../../../../docs/reference/error-reference.md', import.meta.url)),
      'utf-8',
    );
    const sections = new Set(
      [...reference.matchAll(/^####? (.+)$/gm)].map(([, heading = '']) =>
        docsUrlFor(
          heading
            .toLowerCase()
            .replace(/[^\w\- ]/g, '')
            .replaceAll(' ', '-'),
        ),
      ),
    );
    const opened = all.flatMap(({ url }) => (url === undefined ? [] : [url]));

    expect(opened.length).toBeGreaterThan(0);
    expect(opened.filter((url) => !sections.has(url))).toEqual([]);
  });
});
