import { migrationRunnerFailure } from '@internal/framework-components/control';
import { describe, expect, it } from 'vitest';
import { dbInitRunnerFailureError } from '../../src/utils/db-init-failure';
import { runnerFailureError } from '../../src/utils/runner-failure-error';
import { dbInitError, dbUpdateError, migrateError } from './runner-failure-errors';

const failed = (failingSpace: string | undefined) =>
  migrationRunnerFailure('MIGRATION.EXECUTION_FAILED', 'Operation table.audit failed', {
    why: 'Table already exists. The operations that ran before the failure stay applied.',
    meta: failingSpace === undefined ? {} : { failingSpace },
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
        { cwd: '/work/app', configPath: undefined, dbGiven: false },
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

  it.each([
    { command: 'db migrate', error: migrateError, again: 'then run `{bin} db migrate`.' },
    { command: 'db init', error: dbInitError, again: 'then re-run `{bin} db init`.' },
    { command: 'db update', error: dbUpdateError, again: 'then re-run `{bin} db update`.' },
  ])(
    'says to do what the message says when an operation failed and nothing else is known: $command',
    ({ error, again }) => {
      const failure = error(
        { summary: 'Operation table.audit failed', why: 'The database refused it.' },
        { cwd: '/work/app', configPath: undefined, dbGiven: false },
      );

      expect(failure.fix).toBe(`Do what the message says, or fix what it names, ${again}`);
    },
  );
});
