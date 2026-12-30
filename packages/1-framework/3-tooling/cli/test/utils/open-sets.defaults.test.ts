import type { FutureCase } from '@internal/utils/types';
import { describe, expect, it } from 'vitest';
import { knownDbSignSpaceOutcome } from '../../src/control-api/operations/db-sign';
import { migrationPlanFromRun } from '../../src/control-api/operations/plan-arguments';
import { controlProgressReporter } from '../../src/orm/progress';
import { mapRefResolutionError } from '../../src/utils/cli-errors';
import { integrityViolationToCheckFailure } from '../../src/utils/integrity-violation-to-check-failure';
import { failedTypeChangeText } from '../../src/utils/runner-failure-advice';

const LATER = 'later' as unknown as FutureCase;

describe('defaults over sets a later release may add to', () => {
  it('treats a ref resolution failure its own release cannot produce as a bug', () => {
    expect(() => mapRefResolutionError({ kind: LATER, input: 'main' })).toThrow(
      'A ref resolution failed with a failure of kind "later".',
    );
  });

  it('treats a reference grammar its own release cannot produce as a bug', () => {
    expect(() =>
      mapRefResolutionError({ kind: 'not-found', input: 'main', grammar: 'snapshot' }),
    ).toThrow('A ref resolution failed for the grammar "snapshot".');
  });

  it('treats an integrity violation its own release cannot produce as a bug', () => {
    expect(() =>
      integrityViolationToCheckFailure({ kind: LATER }, 'migrations', {
        cwd: '/app',
        configPath: undefined,
        dbGiven: false,
      }),
    ).toThrow('The integrity check found a violation of kind "later".');
  });

  it('treats a plan origin its own release cannot produce as a bug', () => {
    expect(() =>
      migrationPlanFromRun(undefined, {
        kind: LATER,
        fromHash: null,
        fromContract: null,
      }),
    ).toThrow('The plan\'s origin resolved to a resolution of kind "later".');
  });

  it('treats a progress event its own release cannot produce as a bug', () => {
    const reporter = controlProgressReporter(() => {});
    expect(() => reporter({ action: 'dbInit', kind: LATER, spanId: 'plan' })).toThrow(
      'The control API reported a progress event of kind "later".',
    );
  });

  it('reports each way a span ends as an engine step outcome', () => {
    const reported: unknown[] = [];
    const reporter = controlProgressReporter((event) => reported.push(event));
    for (const outcome of ['ok', 'skipped', 'error']) {
      reporter({ action: 'dbInit', kind: 'spanEnd', spanId: 'plan', outcome });
    }
    expect(reported).toEqual(
      ['ok', 'skipped', 'failed'].map((outcome) => ({
        kind: 'step-finished',
        step: 'plan',
        id: 'plan',
        outcome,
      })),
    );
  });

  it('treats a span outcome its own release cannot produce as a bug', () => {
    const reporter = controlProgressReporter(() => {});
    expect(() =>
      reporter({ action: 'dbInit', kind: 'spanEnd', spanId: 'plan', outcome: 'cancelled' }),
    ).toThrow('The control API reported a span that ended with "cancelled".');
  });

  it('words a conversion that failed for a reason it does not know', () => {
    expect(failedTypeChangeText({ by: 'conversion', reason: 'timedOut', field: 'User.age' })).toBe(
      'The conversion of field "User.age" failed.',
    );
  });

  it.each([
    [{ status: LATER, space: 'app' } as const, 'db sign returned the outcome "later".'],
    [
      { status: 'conflict', reason: LATER, space: 'app' } as const,
      'db sign returned a signature conflict for the reason "later".',
    ],
  ])('treats a db sign outcome its own release cannot return as a bug', (outcome, message) => {
    expect(() => knownDbSignSpaceOutcome(outcome)).toThrow(message);
  });

  it('words a type change converted in a way it does not know', () => {
    expect(failedTypeChangeText({ by: LATER, reason: 'timedOut', field: 'User.age' })).toBe(
      'The change of field "User.age" to its new type failed.',
    );
  });
});
