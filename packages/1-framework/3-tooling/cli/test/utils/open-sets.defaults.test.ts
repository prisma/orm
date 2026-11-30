import { describe, expect, it } from 'vitest';
import { knownDbSignSpaceOutcome } from '../../src/control-api/operations/db-sign';
import { migrationPlanFromRun } from '../../src/control-api/operations/plan-arguments';
import { controlProgressReporter } from '../../src/orm/progress';
import { mapRefResolutionError } from '../../src/utils/cli-errors';
import { integrityViolationToCheckFailure } from '../../src/utils/integrity-violation-to-check-failure';
import { failedTypeChangeText } from '../../src/utils/runner-failure-advice';

describe('defaults over sets a later release may add to', () => {
  it('treats a ref resolution failure its own release cannot produce as a bug', () => {
    expect(() => mapRefResolutionError({ kind: '%future added value', input: 'main' })).toThrow(
      'A ref resolution failed with a failure of kind "%future added value".',
    );
  });

  it('treats a reference grammar its own release cannot produce as a bug', () => {
    expect(() =>
      mapRefResolutionError({ kind: 'not-found', input: 'main', grammar: 'snapshot' }),
    ).toThrow('A ref resolution failed for the grammar "snapshot".');
  });

  it('treats an integrity violation its own release cannot produce as a bug', () => {
    expect(() =>
      integrityViolationToCheckFailure({ kind: '%future added value' }, 'migrations', '/app'),
    ).toThrow('The integrity check found a violation of kind "%future added value".');
  });

  it('treats a plan origin its own release cannot produce as a bug', () => {
    expect(() =>
      migrationPlanFromRun(undefined, {
        kind: '%future added value',
        fromHash: null,
        fromContract: null,
      }),
    ).toThrow('The plan\'s origin resolved to a resolution of kind "%future added value".');
  });

  it('treats a progress event its own release cannot produce as a bug', () => {
    const reporter = controlProgressReporter(() => {});
    expect(() =>
      reporter({ action: 'dbInit', kind: '%future added value', spanId: 'plan' }),
    ).toThrow('The control API reported a progress event of kind "%future added value".');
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
    [
      { status: '%future added value', space: 'app' } as const,
      'db sign returned the outcome "%future added value".',
    ],
    [
      { status: 'conflict', reason: '%future added value', space: 'app' } as const,
      'db sign returned a signature conflict for the reason "%future added value".',
    ],
  ])('treats a db sign outcome its own release cannot return as a bug', (outcome, message) => {
    expect(() => knownDbSignSpaceOutcome(outcome)).toThrow(message);
  });

  it('words a type change converted in a way it does not know', () => {
    expect(
      failedTypeChangeText({ by: '%future added value', reason: 'timedOut', field: 'User.age' }),
    ).toBe('The change of field "User.age" to its new type failed.');
  });
});
