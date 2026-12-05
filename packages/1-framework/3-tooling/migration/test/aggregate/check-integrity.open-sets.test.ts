import type { FutureCase } from '@internal/utils/types';
import { describe, expect, it } from 'vitest';
import { loadProblemToViolation } from '../../src/aggregate/check-integrity';

const LATER = 'later' as unknown as FutureCase;

describe('loadProblemToViolation for a problem a later release adds', () => {
  it('treats a problem its own release cannot produce as a bug', () => {
    expect(() => loadProblemToViolation('app', { kind: LATER, dirName: '20260101_init' })).toThrow(
      'Loading a migration package gave a problem of kind "later".',
    );
  });
});
