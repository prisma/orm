import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import type { NextAction } from '@prisma/cli-engine/protocol';
import { describe, expect, it } from 'vitest';
import { migrationPlanForDatabase } from '../src/control-api/operations/plan-arguments';
import {
  errorStatementNeedsMigrationFile,
  errorStatementOriginUnknown,
} from '../src/utils/cli-errors';
import { chooseAction, editFileAction, runCommandAction } from '../src/utils/next-actions';
import { buildGraph, entry } from './utils/graph-helpers';
import { NOT_RECORDED, reference, toEmitted } from './utils/plan-origins';

const HASH = 'sha256:abc';
const DIR = 'migrations/snapshots/sha256:abc';
const REPLACE_URL = 'Replace any <url> with the URL of the database';
const REF_NAME =
  'db is the ref for your development database: for any other database, give in this and the next steps a ref name no ref in your migrations uses yet, never a ref a deploy runs to, such as production';

function storeOriginSnapshot(lead: string) {
  return [
    chooseAction(`${lead}: put the contract source back to the version the database is at`),
    runCommandAction('Then emit it', '{bin} contract emit'),
    runCommandAction(
      `Then run this command, and check that it plans no operations; if it does plan any, the database has drifted from that contract, so settle that before you go on. ${REPLACE_URL}. ${REF_NAME}`,
      '{bin} db update --advance-ref db --dry-run',
    ),
    runCommandAction(
      'Then store its snapshot, which changes nothing in the database, because the database matches that contract',
      '{bin} db update --advance-ref db',
    ),
    chooseAction('Then put the new contract source back'),
    runCommandAction('Then emit it', '{bin} contract emit'),
    chooseAction(
      'Then run the refused command again with --advance-ref db, or with the ref name you used above',
    ),
  ];
}

function adviceOf(error: ReturnType<typeof errorStatementOriginUnknown>): readonly string[] {
  return error.nextActions.map(({ label }) => label);
}

describe('errorStatementOriginUnknown', () => {
  it('names the database in the db update commands that store the snapshot, when the run was given --db', () => {
    const error = errorStatementOriginUnknown(
      { hash: HASH, snapshotDirectory: DIR, unreadable: undefined },
      { cwd: '/work', configPath: 'app/prisma.config.ts', dbGiven: true },
    );
    expect(
      error.nextActions.flatMap(({ label, command }) =>
        command === undefined ? [] : [{ command, namesUrl: label.includes(REPLACE_URL) }],
      ),
    ).toEqual([
      {
        command: '{bin} contract emit --config app/prisma.config.ts',
        namesUrl: false,
      },
      {
        command:
          '{bin} db update --advance-ref db --dry-run --config app/prisma.config.ts --db <url>',
        namesUrl: true,
      },
      {
        command: '{bin} db update --advance-ref db --config app/prisma.config.ts --db <url>',
        namesUrl: false,
      },
      { command: '{bin} contract emit --config app/prisma.config.ts', namesUrl: false },
    ]);
  });

  it('repeats --config in every command for a database with no signature', () => {
    const error = errorStatementOriginUnknown(
      { hash: null, snapshotDirectory: DIR, unreadable: undefined },
      { cwd: '/work', configPath: 'app/prisma.config.ts', dbGiven: false },
    );
    expect(error.nextActions.flatMap(({ command }) => command ?? [])).toEqual([
      '{bin} contract emit --config app/prisma.config.ts',
      '{bin} db sign --advance-ref db --config app/prisma.config.ts',
      '{bin} contract emit --config app/prisma.config.ts',
    ]);
  });

  const variants = {
    'no signature': errorStatementOriginUnknown(
      {
        hash: null,
        snapshotDirectory: DIR,
        unreadable: undefined,
      },
      undefined,
    ),
    'unreadable snapshot': errorStatementOriginUnknown(
      {
        hash: HASH,
        snapshotDirectory: DIR,
        unreadable: 'Failed to parse',
      },
      undefined,
    ),
    'missing snapshot': errorStatementOriginUnknown(
      {
        hash: HASH,
        snapshotDirectory: DIR,
        unreadable: undefined,
      },
      undefined,
    ),
  };

  it.each(Object.entries(variants))(
    'advises no plan without statements unless it says the plan drops data (%s)',
    (_, error) => {
      for (const advice of adviceOf(error)) {
        if (/without (the )?statements|leave out the statements/i.test(advice)) {
          expect(advice).toContain(
            'drops the storage of each renamed model or field with its data',
          );
        }
      }
    },
  );

  it('never offers migration plan --from as a route for db update', () => {
    for (const error of Object.values(variants)) {
      expect(error.toEnvelope().nextActions ?? []).not.toContainEqual(
        expect.objectContaining({ command: expect.stringContaining('migration plan') }),
      );
    }
  });

  it('says why the snapshot is missing and gives the route that stores it first', () => {
    const envelope = variants['missing snapshot'].toEnvelope();
    expect(envelope.why).toContain(
      'stores the snapshot of the contract it applies only when it advances a ref',
    );
    expect(envelope.why).toMatch(
      /advanced no ref\. Adding --advance-ref to this command alone does not help: it would store the new contract, not the one the database is at\. `migration plan --from` does not apply to `db update`\.$/,
    );
    expect(envelope.nextActions).toEqual(
      storeOriginSnapshot(
        'Store the snapshot of the contract the database is at, then run the rename',
      ),
    );
  });

  it('says how to store an unreadable snapshot again when no good copy exists', () => {
    expect(variants['unreadable snapshot'].nextActions).toEqual([
      chooseAction('Restore migrations/snapshots/ from version control'),
      chooseAction(
        `Or, if no good copy exists, move ${DIR} out of migrations/snapshots/, because a snapshot that is there is never replaced`,
      ),
      ...storeOriginSnapshot('Then store the snapshot again from the contract the database is at'),
    ]);
  });

  it('gives a database with no signature the steps that record the contract it is at, beside leaving the statements out', () => {
    const envelope = variants['no signature'].toEnvelope();
    expect((envelope.nextActions ?? []).map(({ label }) => label)).toEqual([
      'Leave out the statements. If the database already holds data under the old names, preview the plan with --dry-run first. A plan made without statements drops the storage of each renamed model or field with its data and creates it again under the new name, and asks for consent before it does, unless the database permits data loss.',
      'Or keep the data of what was renamed: write the contract source so that it describes the database as it is now, before your change, and declares each model or field whose data you want to keep, stored under the name it has in the database',
      'Then emit it',
      `Then record it as the contract the database is at and store its snapshot: db sign checks that the database has everything that contract declares. ${REPLACE_URL}. ${REF_NAME}. If it reports that the database lacks something your application's contract declares, change the contract source until it does not; an extension it reports as not signed is set up by the last step`,
      'Then put the new contract source back',
      'Then emit it',
      'Then run the refused command again with --advance-ref db, or with the ref name you used above',
    ]);
  });

  it.each([
    ['no signature', null],
    ['missing snapshot', HASH],
  ] as const)(
    'tells a command run with --no-advance-ref to replace it when run again (%s)',
    (_, hash) => {
      const envelope = errorStatementOriginUnknown(
        { hash, snapshotDirectory: DIR, unreadable: undefined },
        {
          cwd: '/work',
          configPath: undefined,
          dbGiven: false,
          rerunArgs: ['--no-advance-ref', '--rename', 'Profile:User'],
        },
      ).toEnvelope();

      expect((envelope.nextActions ?? []).at(-1)?.label).toBe(
        'Then run the refused command again with --advance-ref db in place of --no-advance-ref, or with the ref name you used above',
      );
    },
  );
});

describe('errorStatementNeedsMigrationFile', () => {
  function afterPlan(
    apply: string,
    runWritten = 'node <migration directory>/migration.ts',
  ): readonly NextAction[] {
    return [
      editFileAction('Then fill in the migration.ts that plan writes'),
      runCommandAction('Then run the migration.ts that plan writes', runWritten),
      runCommandAction('Then apply the migrations to the database', apply),
      chooseAction(
        'Or run db update without these statements; it then asks before it loses any data, unless the database permits data loss',
      ),
    ];
  }

  function commandOf(error: ReturnType<typeof errorStatementNeedsMigrationFile>) {
    return (error.toEnvelope().nextActions ?? []).flatMap((action) =>
      'command' in action && typeof action.command === 'string' ? [action.command] : [],
    );
  }

  it('plans to the ref db update was given, and applies to it', () => {
    const envelope = errorStatementNeedsMigrationFile(
      [{ verb: 'backfill', text: 'User.email' }],
      [{ verb: 'backfill', text: 'User.email' }],
      undefined,
      { from: reference('db'), to: reference('production') },
    ).toEnvelope();

    expect(envelope.nextActions).toEqual([
      runCommandAction(
        'Plan the change into a migration file to fill in',
        '{bin} migration plan --from db --to production --backfill User.email',
      ),
      ...afterPlan('{bin} db migrate --to production'),
    ]);
  });

  it('lists the edit of the migration on disk before the command that applies it', () => {
    const envelope = errorStatementNeedsMigrationFile(
      [{ verb: 'convert', text: 'User.years' }],
      [{ verb: 'convert', text: 'User.years' }],
      undefined,
      { ...toEmitted(reference('db')), migrationsToTarget: { kind: 'on-disk' } },
    ).toEnvelope();

    expect(envelope.nextActions).toEqual([
      {
        kind: 'user-choice',
        label:
          'Write what these statements ask for in the migration.ts of the migration on disk that changes the field, and run that migration.ts with `node`',
      },
      {
        kind: 'run-command',
        label: 'Then apply the migrations on disk',
        command: '{bin} db migrate',
      },
      {
        kind: 'user-choice',
        label:
          'Or run db update without these statements; it then asks before it loses any data, unless the database permits data loss',
      },
    ]);
  });

  it('for a database with no signature, lists how to adopt it before the command that applies the migrations on disk', () => {
    const A = 'a'.repeat(64);
    const envelope = errorStatementNeedsMigrationFile(
      [{ verb: 'convert', text: 'User.years' }],
      [{ verb: 'convert', text: 'User.years' }],
      undefined,
      migrationPlanForDatabase(
        { graph: buildGraph([entry(EMPTY_CONTRACT_HASH, A, 'm1')]), refs: {}, emittedHash: A },
        null,
        { kind: 'emitted' },
        '{bin} db sign',
      ),
    ).toEnvelope();

    const adopt =
      'The database has no contract signature, so `db migrate` applies the migrations on disk from the first one, which fits only an empty database. A database that is not empty needs adopting first: record the contract it is at with `{bin} db sign <contract>`, naming the migration whose result it matches (`{bin} migration list` shows them), and `db migrate` then applies only the migrations after it';
    expect((envelope.nextActions ?? []).map(({ kind, label }) => [kind, label])).toEqual([
      [
        'user-choice',
        'Write what these statements ask for in the migration.ts of the migration on disk that changes the field, and run that migration.ts with `node`',
      ],
      ['user-choice', `${adopt}.`],
      ['run-command', 'Then apply the migrations on disk'],
      [
        'user-choice',
        'Or run db update without these statements; it then asks before it loses any data, unless the database permits data loss',
      ],
    ]);
  });

  it('for a database behind its migrations, gives applying them first as the first next action', () => {
    const A = 'a'.repeat(64);
    const B = 'b'.repeat(64);
    const envelope = errorStatementNeedsMigrationFile(
      [{ verb: 'convert', text: 'User.years' }],
      [{ verb: 'convert', text: 'User.years' }],
      undefined,
      migrationPlanForDatabase(
        { graph: buildGraph([entry(A, B, 'm1')]), refs: {}, emittedHash: 'c'.repeat(64) },
        { storageHash: A, invariants: [] },
        { kind: 'emitted' },
        '{bin} db sign',
      ),
    ).toEnvelope();

    expect({ nextActions: envelope.nextActions }).toEqual({
      nextActions: [
        {
          kind: 'run-command',
          label:
            'Apply the migrations on disk the database has not applied, then run the command again',
          command: `{bin} db migrate --to ${B}`,
        },
        {
          kind: 'user-choice',
          label:
            'Or run db update without these statements; it then asks before it loses any data, unless the database permits data loss',
        },
      ],
    });
  });

  it('says that applying them first fits only an empty database, when db sign is refused there', () => {
    const B = 'b'.repeat(64);
    const error = errorStatementNeedsMigrationFile(
      [{ verb: 'convert', text: 'User.years' }],
      [{ verb: 'convert', text: 'User.years' }],
      undefined,
      {
        ...migrationPlanForDatabase(
          {
            graph: buildGraph([entry(EMPTY_CONTRACT_HASH, B, 'm1')]),
            refs: {},
            emittedHash: 'c'.repeat(64),
          },
          null,
          { kind: 'emitted' },
          '{bin} db sign',
        ),
        signRefused: true,
      },
    );

    expect(error.nextActions).toEqual([
      chooseAction(
        "The database has no contract signature, so `db migrate` applies the migrations on disk from the first one, which fits only an empty database. This database's change policy permits only migrations, so `db sign` cannot adopt it: if it is not empty, report it to whoever owns the database.",
      ),
      runCommandAction(
        'On an empty database, apply the migrations on disk the database has not applied, then run the command again',
        `{bin} db migrate --to ${B}`,
      ),
      chooseAction(
        'Or run db update without these statements; it then asks before it loses any data, unless the database permits data loss',
      ),
    ]);
  });

  it('names the refused statements, and gives migration plan every statement it accepts, in the order given', () => {
    const envelope = errorStatementNeedsMigrationFile(
      [
        { verb: 'rename', text: 'User.age:User.years' },
        { verb: 'allow', text: 'User' },
        { verb: 'convert', text: 'User.years' },
        { verb: 'delete', text: 'Legacy' },
        { verb: 'backfill', text: 'User.email' },
      ],
      [
        { verb: 'convert', text: 'User.years' },
        { verb: 'backfill', text: 'User.email' },
      ],
      undefined,
      toEmitted(reference('db')),
    ).toEnvelope();

    expect(envelope).toMatchObject({
      code: 'MIGRATION.STATEMENT_NEEDS_MIGRATION_FILE',
      summary: 'db update cannot carry out "--convert User.years" and "--backfill User.email"',
      why: expect.stringContaining('db update has no migration file to fill'),
      nextActions: [
        runCommandAction(
          'Plan the change into a migration file to fill in',
          '{bin} migration plan --from db --rename User.age:User.years --convert User.years --delete Legacy --backfill User.email',
        ),
        ...afterPlan('{bin} db migrate'),
      ],
      meta: {
        statements: [
          { verb: 'convert', text: 'User.years' },
          { verb: 'backfill', text: 'User.email' },
        ],
      },
    });
  });

  it('prints no migration plan when no plan can start where the database is', () => {
    const envelope = errorStatementNeedsMigrationFile(
      [{ verb: 'convert', text: 'User.years' }],
      [{ verb: 'convert', text: 'User.years' }],
      undefined,
      toEmitted(NOT_RECORDED),
    ).toEnvelope();

    expect({
      why: envelope.why,
      nextActions: envelope.nextActions,
      commands: commandOf(
        errorStatementNeedsMigrationFile(
          [{ verb: 'convert', text: 'User.years' }],
          [{ verb: 'convert', text: 'User.years' }],
          undefined,
          toEmitted(NOT_RECORDED),
        ),
      ),
    }).toEqual({
      why: `--convert of a field asks for a migration file with a slot for the code that converts its values, and db update has no migration file to fill: it applies its plan directly. No migration can be planned for them either. ${NOT_RECORDED.kind === 'none' ? NOT_RECORDED.reason : ''}.`,
      nextActions: [
        chooseAction(
          'Run db update without these statements; it then asks before it loses any data, unless the database permits data loss',
        ),
      ],
      commands: [],
    });
  });

  it('gives the reason of each statement it refuses, and only those', () => {
    const why = (refused: readonly { verb: 'convert' | 'backfill'; text: string }[]) =>
      errorStatementNeedsMigrationFile(
        refused,
        refused,
        undefined,
        toEmitted(reference('db')),
      ).toEnvelope().why;

    expect([
      why([{ verb: 'backfill', text: 'GeoPoint.seen' }]),
      why([{ verb: 'convert', text: 'User.age' }]),
    ]).toEqual([
      '--backfill asks for a migration file with a slot for the value that fills the field, and db update has no migration file to fill: it applies its plan directly.',
      '--convert of a field asks for a migration file with a slot for the code that converts its values, and db update has no migration file to fill: it applies its plan directly.',
    ]);
  });

  it('repeats the --config the CLI was given in each command it prints', () => {
    const envelope = errorStatementNeedsMigrationFile(
      [{ verb: 'convert', text: 'User.years' }],
      [{ verb: 'convert', text: 'User.years' }],
      {
        cwd: '/work',
        configPath: 'app/prisma.config.ts',
        dbGiven: false,
      },
      toEmitted(reference('db')),
    ).toEnvelope();

    expect({
      nextActions: envelope.nextActions,
    }).toEqual({
      nextActions: [
        runCommandAction(
          'Plan the change into a migration file to fill in',
          '{bin} migration plan --from db --convert User.years --config app/prisma.config.ts',
        ),
        ...afterPlan(
          '{bin} db migrate --config app/prisma.config.ts',
          'node <migration directory>/migration.ts --config app/prisma.config.ts',
        ),
      ],
    });
  });

  it('quotes a value a shell would read', () => {
    const error = errorStatementNeedsMigrationFile(
      [
        { verb: 'rename', text: "Old's:New" },
        { verb: 'backfill', text: 'User.$(x)' },
      ],
      [{ verb: 'backfill', text: 'User.$(x)' }],
      undefined,
      toEmitted(reference('db')),
    );

    expect(commandOf(error).slice(0, 1)).toEqual([
      `{bin} migration plan --from db --rename 'Old'\\''s:New' --backfill 'User.$(x)'`,
    ]);
  });
});
