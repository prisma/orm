import { runtimeError } from '@internal/framework-components/runtime';
import { structuredError } from '@internal/utils/structured-error';
import { describe, expect, it } from 'vitest';
import { failureAfterWrite, mongoInTransaction, writeOutcomeOn } from '../src/decode-failures';

describe('failureAfterWrite', () => {
  it('says in the details that the write is applied, and has the error as its cause', () => {
    const error = runtimeError('RUNTIME.DECODE_FAILED', 'The value is refused.', { path: 'age' });

    const failure = failureAfterWrite(error, 'applied');

    expect(failure).toMatchObject({
      code: 'RUNTIME.DECODE_FAILED',
      message:
        'The value is refused. The write was applied before its result was read, so do not repeat it.',
      details: { path: 'age', write: 'applied' },
      cause: error,
    });
    expect(error.details).toEqual({ path: 'age' });
  });

  it('says that a write in a transaction waits for the commit', () => {
    const error = runtimeError('RUNTIME.DECODE_FAILED', 'The value is refused.', {});

    expect(failureAfterWrite(error, writeOutcomeOn({ [mongoInTransaction]: true }))).toMatchObject({
      message:
        'The value is refused. The write was made in the transaction before its result was read, and takes effect only if the transaction commits, so do not repeat it in the same transaction.',
      details: { write: 'in-transaction' },
    });
    expect(writeOutcomeOn({})).toBe('applied');
  });

  it('puts the write in the details of a structured error too, and keeps its advice', () => {
    const error = structuredError('RUNTIME.TEMPORAL_UNAVAILABLE', 'Temporal is missing', {
      why: 'This Node has none.',
      fix: 'Install temporal-polyfill.',
      meta: { global: 'Temporal' },
    });

    expect(failureAfterWrite(error, 'applied')).toMatchObject({
      code: 'RUNTIME.TEMPORAL_UNAVAILABLE',
      message: expect.stringMatching(/^Temporal is missing\. The write was applied/),
      why: 'This Node has none.',
      fix: 'Install temporal-polyfill.',
      meta: { global: 'Temporal' },
      details: { global: 'Temporal', write: 'applied' },
      cause: error,
    });
  });

  it('returns an error that is not one of Prisma as it is', () => {
    class Denied extends Error {
      override readonly name = 'Denied';
      readonly code = 'APP.DENIED';
    }
    const errors = [new Denied('no'), new Error('driver'), 'text', undefined];

    expect(errors.map((error) => failureAfterWrite(error, 'applied'))).toEqual(errors);
    expect(errors.every((error) => failureAfterWrite(error, 'applied') === error)).toBe(true);
  });
});
