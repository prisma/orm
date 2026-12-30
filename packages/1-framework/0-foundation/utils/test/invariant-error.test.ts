import { describe, expect, it } from 'vitest';
import { assertDefined, invariant } from '../src/assertions';
import { assertNever, InvariantError, isInvariantError } from '../src/invariant-error';
import { structuredError } from '../src/structured-error';

describe('InvariantError', () => {
  it('is an Error with name InvariantError', () => {
    const error = new InvariantError('bug');
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('InvariantError');
    expect(error.message).toBe('bug');
  });

  it('carries cause when passed', () => {
    const cause = new Error('root cause');
    const error = new InvariantError('bug', { cause });
    expect(error.cause).toBe(cause);
  });
});

describe('isInvariantError', () => {
  it('true for an InvariantError', () => {
    expect(isInvariantError(new InvariantError('bug'))).toBe(true);
  });

  it('false for a plain Error', () => {
    expect(isInvariantError(new Error('x'))).toBe(false);
  });

  it('false for a structuredError', () => {
    expect(isInvariantError(structuredError('CONTRACT.SIGNATURE_MISSING', 'm'))).toBe(false);
  });

  it('false for null', () => {
    expect(isInvariantError(null)).toBe(false);
  });
});

describe('assertNever', () => {
  it('throws an InvariantError', () => {
    expect(() => assertNever('unexpected' as never)).toThrow(InvariantError);
  });

  it('throws with the given message', () => {
    expect(() => assertNever('unexpected' as never, 'custom message')).toThrow('custom message');
  });
});

describe('invariant and assertDefined rebuilt on InvariantError', () => {
  it('invariant throws an InvariantError', () => {
    expect(() => invariant(false, 'condition failed')).toThrow(InvariantError);
    expect(() => invariant(false, 'condition failed')).toThrow('condition failed');
  });

  it('assertDefined throws an InvariantError', () => {
    expect(() => assertDefined(null, 'value was null')).toThrow(InvariantError);
    expect(() => assertDefined(null, 'value was null')).toThrow('value was null');
  });
});
