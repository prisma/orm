import type { FutureCase } from '@internal/utils/types';
import { describe, expect, it } from 'vitest';
import { refusalReason } from '../src/default-refusal-reason';

const LATER = 'later' as unknown as FutureCase;

describe('refusalReason for a default refusal a later release adds', () => {
  it('treats a refusal its own release cannot produce as a bug', () => {
    expect(() => refusalReason({ kind: LATER, elementIndex: undefined })).toThrow(
      'A default refusal of kind "later" has no wording.',
    );
  });
});
