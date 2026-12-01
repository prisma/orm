import { isPoolAcquireTimeoutError, SqlConnectionError, SqlQueryError } from '@internal/sql-errors';
import { describe, expect, it } from 'vitest';
import {
  normalizePgConnectFailure,
  normalizePgErrorByCode,
  normalizePgPoolAcquireFailure,
} from '../src/normalize-error';

const message = 'timeout exceeded when trying to connect';

describe('pool acquisition error normalization', () => {
  it('classifies only an uncoded pg-pool timeout and retains the original cause', () => {
    const original = new Error(message);
    const error = normalizePgPoolAcquireFailure(original);
    expect(isPoolAcquireTimeoutError(error)).toBe(true);
    expect(error.cause).toBe(original);
    expect(error).toMatchObject({ transient: true, reason: 'pool_acquire_timeout' });
    expect(isPoolAcquireTimeoutError(normalizePgConnectFailure(original))).toBe(false);
    expect(normalizePgErrorByCode(original)).toBe(original);
  });

  it.each(['23505', 'P0001', 'ECONNRESET', 'CUSTOM'])(
    'keeps code %s authoritative over a matching message',
    (code) => {
      const original = Object.assign(new Error(message), { code });
      const error = normalizePgPoolAcquireFailure(original);
      expect(isPoolAcquireTimeoutError(error)).toBe(false);
      expect(error.cause).toBe(original);
      if (code === '23505' || code === 'P0001') {
        expect(SqlQueryError.is(error)).toBe(true);
        expect(error).toMatchObject({ sqlState: code });
      }
    },
  );

  it('preserves previously normalized failures without adding an admission claim', () => {
    for (const error of [new SqlQueryError(message), new SqlConnectionError(message)]) {
      expect(normalizePgPoolAcquireFailure(error)).toBe(error);
      expect(isPoolAcquireTimeoutError(error)).toBe(false);
    }
  });

  it('does not classify new connection timeouts, lookalikes or unknown values as queue saturation', () => {
    for (const error of [
      new Error('Connection terminated due to connection timeout'),
      new Error(`prefix ${message}`),
      message,
      { message },
      undefined,
    ]) {
      expect(isPoolAcquireTimeoutError(normalizePgPoolAcquireFailure(error))).toBe(false);
    }
  });
});
