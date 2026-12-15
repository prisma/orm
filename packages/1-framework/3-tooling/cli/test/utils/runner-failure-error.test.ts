import { migrationRunnerFailure } from '@internal/framework-components/control';
import { describe, expect, it } from 'vitest';
import { dbInitRunnerFailureError } from '../../src/utils/db-init-failure';
import { runnerFailureError } from '../../src/utils/runner-failure-error';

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

  describe('after the command brought the Prisma contract space up to date', () => {
    const SENTENCE =
      'Before the apply, Prisma brought the records it keeps for itself in this database up to date, and that change stays.';

    it('says so last, after the space the apply stopped in, and records it in the meta', () => {
      const error = runnerFailureError(failed('audit'), [], { prismaContractSpaceApplied: true });

      expect({
        code: error.code,
        message: error.message,
        why: error.why,
        meta: error.meta,
      }).toEqual({
        code: 'MIGRATION.EXECUTION_FAILED',
        message: 'Operation table.audit failed',
        why: `Table already exists. The operations that ran before the failure stay applied. The apply stopped in contract space "audit". ${SENTENCE}`,
        meta: { failingSpace: 'audit', prismaContractSpaceApplied: true },
      });
    });

    it("db init's failure says so too", () => {
      const error = dbInitRunnerFailureError(
        failed('app'),
        { prismaContractSpaceApplied: true },
        { cwd: '/work/app', configPath: undefined, dbGiven: false },
      );

      expect({ why: error.why, meta: error.meta }).toEqual({
        why: `Table already exists. The operations that ran before the failure stay applied. ${SENTENCE}`,
        meta: { failingSpace: 'app', prismaContractSpaceApplied: true },
      });
    });

    it("ends the runner's why with a full stop before it, and stands alone without one", () => {
      const unpunctuated = migrationRunnerFailure('MIGRATION.EXECUTION_FAILED', 'Failed', {
        why: 'The failed apply changed nothing',
        meta: { failingSpace: 'app' },
      });
      const withoutWhy = migrationRunnerFailure('MIGRATION.EXECUTION_FAILED', 'Failed', {
        meta: {},
      });

      expect([
        runnerFailureError(unpunctuated, [], { prismaContractSpaceApplied: true }).why,
        runnerFailureError(withoutWhy, [], { prismaContractSpaceApplied: true }).why,
      ]).toEqual([`The failed apply changed nothing. ${SENTENCE}`, SENTENCE]);
    });
  });
});
