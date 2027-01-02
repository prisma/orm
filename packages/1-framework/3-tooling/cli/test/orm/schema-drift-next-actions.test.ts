import type { DiffableNode, SchemaDiffIssue } from '@internal/framework-components/control';
import { describe, expect, it } from 'vitest';
import { schemaDriftNextActions } from '../../src/orm/db/verification';

const node: DiffableNode = {
  id: 'default',
  nodeKind: 'sql-column-default',
  isEqualTo: () => false,
  children: () => [],
};

const differs: SchemaDiffIssue = {
  path: ['public', 'event', 'on', 'default'],
  expected: node,
  actual: node,
  explanation: { text: 'The contract holds 1, and the database holds 2.', cause: 'differs' },
};
const possiblyEquivalent: SchemaDiffIssue = {
  path: ['public', 'event', 'at', 'default'],
  expected: node,
  actual: node,
  explanation: {
    text: 'The database reads this default back as sql`(now())`.',
    cause: 'possibly-equivalent',
  },
};
const inProgress: SchemaDiffIssue = {
  path: ['public', 'event', 'example'],
  expected: node,
  actual: node,
  explanation: { text: 'The database is still working on this.', cause: 'in-progress' },
};
const extra: SchemaDiffIssue = { path: ['public', 'event', 'extra'], actual: node };
const plain: SchemaDiffIssue = { path: ['public', 'event', 'id'], expected: node };
const databaseCapabilitiesNotProvided: SchemaDiffIssue = {
  path: ['requiredCapabilities'],
  expected: node,
  explanation: {
    text: 'This release of Prisma requires PostgreSQL 15 or later. This database runs PostgreSQL 14.10. Upgrade the database to PostgreSQL 15 or later.',
    cause: 'database-capabilities-not-provided',
    notProvided: {
      database: 'PostgreSQL',
      findings: [{ kind: 'older-than-supported', databaseVersion: '14.10', oldestSupported: 15 }],
    },
  },
};

const waitForDatabase = (verb: string) => ({
  kind: 'user-choice',
  label: `Wait until the database has finished what is still in progress, then ${verb} again`,
});
const writeAsStored = (retry: string) => ({
  kind: 'user-choice',
  label: `If the database only stored a value in a form of its own, write it in the contract source as the database stores it, re-run contract emit, then ${retry}`,
});
const dbUpdate = (verb: string, command = '{bin} db update') => ({
  kind: 'run-command',
  label: `Change the database to match the contract, then ${verb} again`,
  command,
});
const decideFirst = {
  kind: 'user-choice',
  label:
    'Decide first whether what only the database has may be deleted, because db update deletes it',
};
const dbUpdateIfItMayGo = (verb: string) => ({
  ...dbUpdate(verb),
  label: `If it may be deleted, change the database to match the contract, then ${verb} again`,
});
const IF_IT_CAN = 'if a contract can hold what is there, ';
const describeOtherIssues = (retry: string, condition = '') => ({
  kind: 'user-choice',
  label: `Or, for the other issues, ${condition}change the contract source to describe the database as it is, re-run contract emit, then ${retry}`,
});
const describeDatabase = (retry: string, condition = '') => ({
  kind: 'user-choice',
  label: `Or${condition === '' ? ' ' : `, ${condition}`}change the contract source to describe the database as it is, re-run contract emit, then ${retry}`,
});

const BY_DB_UPDATE = { kind: 'db-update' } as const;
const SIGN_EARLIER = '{bin} db sign <migration directory> --force';
const BY_MIGRATIONS = { kind: 'migrations', signEarlier: SIGN_EARLIER } as const;
const signEarlier = {
  kind: 'run-command',
  label:
    'If the database is at an earlier contract, sign that contract by the directory of the last migration it applied, then run db migrate',
  command: SIGN_EARLIER,
};
const authorMigrations = {
  kind: 'user-choice',
  label:
    'Otherwise author migrations that bring the database back onto the migration graph, then run db migrate',
};

describe('schemaDriftNextActions', () => {
  it('offers db update, then a change to the contract source, for db sign', () => {
    expect(
      schemaDriftNextActions({
        invocation: undefined,
        verb: 'sign',
        contractRef: undefined,
        issues: [],
        recovery: BY_DB_UPDATE,
        databaseRefused: false,
        dbUpdateDeletes: false,
        leftByDbUpdate: undefined,
      }),
    ).toEqual([dbUpdate('sign'), describeDatabase('sign again')]);
  });

  it('says verify again for db verify', () => {
    expect(
      schemaDriftNextActions({
        invocation: undefined,
        verb: 'verify',
        contractRef: undefined,
        issues: [plain],
        recovery: BY_DB_UPDATE,
        databaseRefused: false,
        dbUpdateDeletes: false,
        leftByDbUpdate: undefined,
      }),
    ).toEqual([dbUpdate('verify'), describeDatabase('verify again')]);
  });

  it('aims db update at the ref being signed, and the contract change at the emitted contract', () => {
    expect(
      schemaDriftNextActions({
        invocation: undefined,
        verb: 'sign',
        contractRef: 'staging',
        issues: [],
        recovery: BY_DB_UPDATE,
        databaseRefused: false,
        dbUpdateDeletes: false,
        leftByDbUpdate: undefined,
      }),
    ).toEqual([
      dbUpdate('sign', '{bin} db update --to "staging"'),
      describeDatabase('sign the emitted contract instead of "staging"'),
    ]);
  });

  it('offers writing the stored form, then db update for real drift', () => {
    expect(
      schemaDriftNextActions({
        invocation: undefined,
        verb: 'verify',
        contractRef: undefined,
        issues: [possiblyEquivalent],
        recovery: BY_DB_UPDATE,
        databaseRefused: false,
        dbUpdateDeletes: false,
        leftByDbUpdate: undefined,
      }),
    ).toEqual([writeAsStored('verify again'), dbUpdate('verify')]);
  });

  it('aims each action at the ref being signed when a value may be in the database form', () => {
    expect(
      schemaDriftNextActions({
        invocation: undefined,
        verb: 'sign',
        contractRef: 'staging',
        issues: [possiblyEquivalent],
        recovery: BY_DB_UPDATE,
        databaseRefused: false,
        dbUpdateDeletes: false,
        leftByDbUpdate: undefined,
      }),
    ).toEqual([
      writeAsStored('sign the emitted contract instead of "staging"'),
      dbUpdate('sign', '{bin} db update --to "staging"'),
    ]);
  });

  it('names the other issues in the contract change beside writing the stored form, once each', () => {
    expect(
      schemaDriftNextActions({
        invocation: undefined,
        verb: 'verify',
        contractRef: undefined,
        issues: [possiblyEquivalent, plain, possiblyEquivalent],
        recovery: BY_DB_UPDATE,
        databaseRefused: false,
        dbUpdateDeletes: false,
        leftByDbUpdate: undefined,
      }),
    ).toEqual([
      writeAsStored('verify again'),
      dbUpdate('verify'),
      describeOtherIssues('verify again'),
    ]);
  });

  it('offers db update, then a change to the contract source, for an issue whose values differ', () => {
    expect(
      schemaDriftNextActions({
        invocation: undefined,
        verb: 'verify',
        contractRef: undefined,
        issues: [differs],
        recovery: BY_DB_UPDATE,
        databaseRefused: false,
        dbUpdateDeletes: false,
        leftByDbUpdate: undefined,
      }),
    ).toEqual([dbUpdate('verify'), describeDatabase('verify again')]);
  });

  it("names the other issues beside writing the stored form when an issue's values differ", () => {
    expect(
      schemaDriftNextActions({
        invocation: undefined,
        verb: 'verify',
        contractRef: undefined,
        issues: [differs, possiblyEquivalent],
        recovery: BY_DB_UPDATE,
        databaseRefused: false,
        dbUpdateDeletes: false,
        leftByDbUpdate: undefined,
      }),
    ).toEqual([
      writeAsStored('verify again'),
      dbUpdate('verify'),
      describeOtherIssues('verify again'),
    ]);
  });

  it('offers no db update when the change policy permits only migrations: signing the contract the database is at, or migrations', () => {
    expect(
      schemaDriftNextActions({
        invocation: undefined,
        verb: 'sign',
        contractRef: undefined,
        issues: [plain],
        recovery: BY_MIGRATIONS,
        databaseRefused: false,
        dbUpdateDeletes: false,
        leftByDbUpdate: undefined,
      }),
    ).toEqual([signEarlier, authorMigrations, describeDatabase('sign again')]);
  });

  it('keeps writing the stored form first when the change policy permits only migrations', () => {
    expect(
      schemaDriftNextActions({
        invocation: undefined,
        verb: 'sign',
        contractRef: 'staging',
        issues: [possiblyEquivalent],
        recovery: BY_MIGRATIONS,
        databaseRefused: false,
        dbUpdateDeletes: false,
        leftByDbUpdate: undefined,
      }),
    ).toEqual([
      writeAsStored('sign the emitted contract instead of "staging"'),
      signEarlier,
      authorMigrations,
    ]);
  });

  it('offers nothing in a run whose database does not provide what a contract requires, which db update, db init and db migrate refuse', () => {
    expect(
      schemaDriftNextActions({
        invocation: undefined,
        verb: 'sign',
        contractRef: undefined,
        issues: [databaseCapabilitiesNotProvided, possiblyEquivalent],
        recovery: BY_DB_UPDATE,
        databaseRefused: true,
        dbUpdateDeletes: false,
        leftByDbUpdate: undefined,
      }),
    ).toEqual([]);
  });

  it("offers nothing for another space's drift in a run whose database is refused", () => {
    expect(
      schemaDriftNextActions({
        invocation: undefined,
        verb: 'verify',
        contractRef: undefined,
        issues: [differs],
        recovery: BY_DB_UPDATE,
        databaseRefused: true,
        dbUpdateDeletes: false,
        leftByDbUpdate: undefined,
      }),
    ).toEqual([]);
  });

  it('names the database in the db update it offers when db.connection in the config has no value', () => {
    expect(
      schemaDriftNextActions({
        invocation: {
          cwd: '/work',
          configPath: undefined,
          dbGiven: false,
          configLacksConnection: true,
        },
        verb: 'verify',
        contractRef: 'production',
        issues: [plain],
        recovery: BY_DB_UPDATE,
        databaseRefused: false,
        dbUpdateDeletes: false,
        leftByDbUpdate: undefined,
      })[0],
    ).toEqual({
      kind: 'run-command',
      label: 'Change the database to match the contract, then verify again',
      command: '{bin} db update --to "production" --db <url>',
    });
  });

  describe('something that db update would delete', () => {
    const actions = (
      verb: 'sign' | 'verify',
      recovery: Parameters<typeof schemaDriftNextActions>[0]['recovery'] = BY_DB_UPDATE,
      dbUpdateDeletes = true,
    ) =>
      schemaDriftNextActions({
        invocation: undefined,
        verb,
        contractRef: undefined,
        recovery,
        databaseRefused: false,
        issues: [differs],
        dbUpdateDeletes,
        leftByDbUpdate: undefined,
      });

    it.each(['verify', 'sign'] as const)(
      'asks whether it may be deleted before it offers db update, for db %s',
      (verb) => {
        expect(actions(verb)).toEqual([
          decideFirst,
          dbUpdateIfItMayGo(verb),
          describeDatabase(`${verb} again`, IF_IT_CAN),
        ]);
      },
    );

    it.each([
      ['control-policy', 'db update leaves this as it is'],
      ['extension', 'db update changes this only by a migration of the extension'],
    ] as const)(
      'does not offer db update where it would delete nothing: %s',
      (leftByDbUpdate, reason) => {
        const offered = schemaDriftNextActions({
          invocation: undefined,
          verb: 'verify',
          contractRef: undefined,
          recovery: BY_DB_UPDATE,
          databaseRefused: false,
          issues: [extra],
          dbUpdateDeletes: true,
          leftByDbUpdate,
        });
        expect(offered).toEqual([
          {
            kind: 'run-command',
            label: `${reason}. Without --strict, db verify accepts or only warns about most of what no contract has`,
            command: '{bin} db verify',
          },
          {
            kind: 'user-choice',
            label: 'Or, if it may go, remove it from the database by hand',
          },
          describeDatabase('verify again', IF_IT_CAN),
        ]);
      },
    );

    it('changes nothing where db update is not offered', () => {
      expect(actions('sign', BY_MIGRATIONS)).toEqual(actions('sign', BY_MIGRATIONS, false));
    });
  });

  describe('something that the database is still working on', () => {
    const actions = (
      issues: readonly SchemaDiffIssue[],
      inputs: Partial<Parameters<typeof schemaDriftNextActions>[0]> = {},
    ) =>
      schemaDriftNextActions({
        invocation: undefined,
        verb: 'verify',
        contractRef: undefined,
        recovery: BY_DB_UPDATE,
        databaseRefused: false,
        dbUpdateDeletes: false,
        leftByDbUpdate: undefined,
        ...inputs,
        issues,
      });

    it.each([
      { when: 'for db verify', inputs: {}, verb: 'verify' },
      { when: 'for db sign', inputs: { verb: 'sign' as const }, verb: 'sign' },
      {
        when: 'for db sign with a ref',
        inputs: { verb: 'sign' as const, contractRef: 'staging' },
        verb: 'sign',
      },
      {
        when: 'for a change policy that permits only migrations',
        inputs: { verb: 'sign' as const, recovery: BY_MIGRATIONS },
        verb: 'sign',
      },
    ])('offers only to wait when nothing else differs, $when', ({ inputs, verb }) => {
      expect(actions([inProgress], inputs)).toEqual([waitForDatabase(verb)]);
      expect(actions([inProgress, inProgress], inputs)).toEqual([waitForDatabase(verb)]);
    });

    it('offers to wait, and the actions for a difference beside it', () => {
      expect(actions([inProgress, differs])).toEqual([
        waitForDatabase('verify'),
        dbUpdate('verify'),
        describeOtherIssues('verify again'),
      ]);
    });

    it('offers to wait, and the actions for a value in the form of the database beside it', () => {
      expect(actions([possiblyEquivalent, inProgress])).toEqual([
        waitForDatabase('verify'),
        writeAsStored('verify again'),
        dbUpdate('verify'),
      ]);
    });

    it('offers to wait, and the actions for something that the contract does not have beside it', () => {
      expect(actions([inProgress, extra], { dbUpdateDeletes: true })).toEqual([
        waitForDatabase('verify'),
        decideFirst,
        dbUpdateIfItMayGo('verify'),
        describeOtherIssues('verify again', IF_IT_CAN),
      ]);
    });

    it('offers to wait, and the migrations for a difference beside it when the policy permits only those', () => {
      expect(actions([inProgress, differs], { verb: 'sign', recovery: BY_MIGRATIONS })).toEqual([
        waitForDatabase('sign'),
        signEarlier,
        authorMigrations,
        describeOtherIssues('sign again'),
      ]);
    });

    it('offers nothing in a run whose database is refused', () => {
      expect(actions([inProgress], { databaseRefused: true })).toEqual([]);
    });
  });
});
