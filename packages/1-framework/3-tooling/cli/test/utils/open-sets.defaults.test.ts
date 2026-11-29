import { describe, expect, it } from 'vitest';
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

  it('gives a reference of a grammar a later release adds a fix that names the grammar', () => {
    const error = mapRefResolutionError({ kind: 'not-found', input: 'main', grammar: 'snapshot' });
    expect(error.fix).toBe('Provide a valid snapshot reference.');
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

  it('words a conversion that failed for a reason it does not know', () => {
    expect(failedTypeChangeText({ by: 'conversion', reason: 'timedOut', field: 'User.age' })).toBe(
      'The conversion of field "User.age" failed.',
    );
  });
});
