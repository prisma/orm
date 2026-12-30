import { migrationRunnerFailure } from '@internal/framework-components/control';
import { describe, expect, it } from 'vitest';
import { errorWithOwnSteps } from '../src/core/migrations/mongo-own-steps';

const failure = migrationRunnerFailure('MIGRATION.PRECHECK_FAILED', 'stopped', {
  why: 'A check failed. The failed apply changed nothing.',
  meta: { databaseUnchanged: true },
});
const nextActions = [{ kind: 'user-choice' as const, label: 'Look first' }];

describe('the error thrown for a failure with steps of its own', () => {
  it('is not made for a failure without steps', () => {
    expect(errorWithOwnSteps(failure, 'app')).toBeUndefined();
  });

  it('keeps the steps and the meta, names an extension space, and claims nothing about the records Prisma keeps', () => {
    const own = Object.assign(migrationRunnerFailure(failure.code, failure.message, failure), {
      fix: 'Look first.',
      nextActions,
    });

    expect(errorWithOwnSteps(own, 'audit')).toMatchObject({
      code: 'MIGRATION.PRECHECK_FAILED',
      message: 'stopped',
      why: 'A check failed. The failed apply changed none of the project\'s collections. The apply stopped in contract space "audit".',
      fix: 'Look first.',
      nextActions,
      meta: { databaseUnchanged: true, failingSpace: 'audit' },
      docsUrl: expect.stringContaining('#MIGRATION.PRECHECK_FAILED'),
      cause: own,
    });
  });
});
