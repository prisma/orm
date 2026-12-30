import {
  type MigrationRunnerFailure,
  migrationRunnerFailure,
} from '@internal/framework-components/control';
import { describe, expect, it } from 'vitest';
import { dbInitRunnerFailureError } from '../../src/utils/db-init-failure';
import { dbUpdateRunnerFailureError } from '../../src/utils/db-update-failure';
import { migrateRunnerFailureError } from '../../src/utils/migrate-failure';
import { runnerFailureError } from '../../src/utils/runner-failure-error';
import { originOf, toEmitted } from './plan-origins';

const failed = (failingSpace: string | undefined) =>
  migrationRunnerFailure('MIGRATION.EXECUTION_FAILED', 'Operation table.audit failed', {
    why: 'Table already exists. The operations that ran before the failure stay applied.',
    meta: failingSpace === undefined ? {} : { failingSpace },
  });

describe('a failure with steps of its own', () => {
  const nextActions = [
    { kind: 'user-choice' as const, label: 'Look at the documents first' },
    { kind: 'open-url' as const, label: 'The steps', url: 'https://example.com/steps' },
  ];
  const invocation = { cwd: '/work/app', configPath: undefined, dbGiven: false };
  const failedCheck = { operationId: 'op', phase: 'precheck' as const, description: 'no table' };
  const facts = {
    failedPrecheck: { operationId: 'op', description: 'no table', planStartsFromSignature: false },
  };
  const mongo = migrationRunnerFailure('MIGRATION.PRECHECK_FAILED', 'Stopped', {
    fix: 'Look at the documents first.',
    nextActions,
    meta: { failingSpace: 'app', failedCheck },
  });
  const sql = migrationRunnerFailure('MIGRATION.EXECUTION_FAILED', 'Stopped', {
    fix: 'Look at the documents first.',
    nextActions,
    meta: { failingSpace: 'app', sqlState: '42P01' },
  });
  const commands = {
    'db migrate': (failure: MigrationRunnerFailure) =>
      migrateRunnerFailureError(failure, facts, undefined, invocation, true),
    'db update': (failure: MigrationRunnerFailure) =>
      dbUpdateRunnerFailureError(failure, facts, {
        migrationPlan: toEmitted(originOf('a')),
        invocation,
      }),
    'db init': (failure: MigrationRunnerFailure) =>
      dbInitRunnerFailureError(failure, facts, { invocation, canInferContract: false }),
  };

  it.each([
    { command: 'db migrate', database: 'MongoDB', failure: mongo },
    { command: 'db migrate', database: 'a SQL database', failure: sql },
    { command: 'db update', database: 'MongoDB', failure: mongo },
    { command: 'db update', database: 'a SQL database', failure: sql },
  ] as const)(
    'keeps them under $command on $database, and gets no advice',
    ({ command, failure }) => {
      const error = commands[command](failure);

      expect({ fix: error.fix, envelope: error.toEnvelope().nextActions }).toEqual({
        fix: 'Look at the documents first.',
        envelope: nextActions,
      });
    },
  );

  it.each([
    ['MongoDB', mongo],
    ['a SQL database', sql],
  ])('gives way to the advice of db init on %s', (_database, failure) => {
    const error = commands['db init'](failure);
    const without = commands['db init'](
      migrationRunnerFailure(failure.code, failure.message, { meta: failure.meta }),
    );

    expect(error.fix).toBe(without.fix);
    expect(error.toEnvelope()).toEqual(without.toEnvelope());
    expect(error.toEnvelope().nextActions).not.toEqual(nextActions);
  });

  it.each(Object.entries(commands))(
    'gets the advice of %s when it has none',
    (_command, report) => {
      const { fix: _fix, nextActions: _nextActions, ...rest } = mongo;
      const error = report(migrationRunnerFailure(mongo.code, mongo.message, { meta: rest.meta }));

      const labels = error.nextActions?.map(({ label }) => label) ?? [];
      expect(labels).not.toEqual([]);
      expect(error.nextActions).not.toEqual(nextActions);
      expect(labels.filter((label) => !error.fix?.includes(label))).toEqual([]);
    },
  );
});

describe('runnerFailureError', () => {
  it('names the contract space the apply stopped in when it is an extension space', () => {
    expect(runnerFailureError(failed('audit'), []).why).toBe(
      'Table already exists. The operations that ran before the failure stay applied. The apply stopped in contract space "audit".',
    );
  });

  it("keeps the runner's why when the apply stopped in the application's space or names no space", () => {
    expect([
      runnerFailureError(failed('app'), []).why,
      runnerFailureError(failed(undefined), []).why,
    ]).toEqual([
      'Table already exists. The operations that ran before the failure stay applied.',
      'Table already exists. The operations that ran before the failure stay applied.',
    ]);
  });

  describe('after the command updated the Prisma contract space', () => {
    const refused = migrationRunnerFailure(
      'MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED',
      'Refused',
      { why: 'The failed apply changed nothing.', meta: { failingSpace: 'app' } },
    );

    it('says that was the only change, in place of "changed nothing", and records it in the meta', () => {
      const error = runnerFailureError(refused, [], { prismaContractSpaceApplied: true });

      expect({ code: error.code, why: error.why, meta: error.meta }).toEqual({
        code: 'MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED',
        why: 'Only the records Prisma keeps for itself in this database were brought up to date.',
        meta: { failingSpace: 'app', prismaContractSpaceApplied: true },
      });
    });

    it('adds it after an outcome that kept changes, before the space the apply stopped in', () => {
      expect(
        runnerFailureError(failed('audit'), [], { prismaContractSpaceApplied: true }).why,
      ).toBe(
        'Table already exists. The operations that ran before the failure stay applied. The records Prisma keeps for itself in this database were also brought up to date. The apply stopped in contract space "audit".',
      );
    });

    it("db init's failure says so too", () => {
      const error = dbInitRunnerFailureError(
        refused,
        { prismaContractSpaceApplied: true },
        {
          invocation: { cwd: '/work/app', configPath: undefined, dbGiven: false },
          canInferContract: false,
        },
      );

      expect({ why: error.why, meta: error.meta }).toEqual({
        why: 'Only the records Prisma keeps for itself in this database were brought up to date.',
        meta: { failingSpace: 'app', prismaContractSpaceApplied: true },
      });
    });

    it('recognises an unpunctuated "changed nothing", and stands alone without a why', () => {
      const unpunctuated = migrationRunnerFailure('MIGRATION.EXECUTION_FAILED', 'Failed', {
        why: 'Boom. The failed apply changed nothing',
        meta: { failingSpace: 'app' },
      });
      const withoutWhy = migrationRunnerFailure('MIGRATION.EXECUTION_FAILED', 'Failed', {
        meta: {},
      });

      expect([
        runnerFailureError(unpunctuated, [], { prismaContractSpaceApplied: true }).why,
        runnerFailureError(withoutWhy, [], { prismaContractSpaceApplied: true }).why,
      ]).toEqual([
        'Boom. Only the records Prisma keeps for itself in this database were brought up to date.',
        'The records Prisma keeps for itself in this database were brought up to date.',
      ]);
    });
  });
});
