import { describe, expect, it } from 'vitest';
import * as errors from '../src/exports/index';

describe('pool acquisition timeout reason', () => {
  it('preserves the native cause and identifies an explicit acquisition timeout', () => {
    const cause = new Error('driver acquisition deadline');
    const error = new errors.SqlConnectionError('pool admission failed', {
      cause,
      transient: true,
      reason: 'pool_acquire_timeout',
    });
    expect(error).toMatchObject({
      kind: 'sql_connection',
      transient: true,
      reason: 'pool_acquire_timeout',
    });
    expect(error.cause).toBe(cause);
    expect(errors).toHaveProperty('isPoolAcquireTimeoutError', expect.any(Function));
    expect(errors.isPoolAcquireTimeoutError(error)).toBe(true);
  });

  it('does not infer admission outcomes from arbitrary error messages or names', () => {
    const message = 'timeout exceeded when trying to connect';
    expect(errors.isPoolAcquireTimeoutError(new Error(message))).toBe(false);
    expect(errors.isPoolAcquireTimeoutError(new errors.SqlConnectionError(message))).toBe(false);
    expect(errors.isPoolAcquireTimeoutError(new errors.SqlQueryError(message))).toBe(false);
    expect(
      errors.isPoolAcquireTimeoutError({
        name: 'SqlConnectionError',
        reason: 'pool_acquire_timeout',
      }),
    ).toBe(false);
  });
});
