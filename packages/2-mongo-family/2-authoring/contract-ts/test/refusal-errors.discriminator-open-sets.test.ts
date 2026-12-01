import type { FutureCase } from '@internal/utils/types';
import { describe, expect, it } from 'vitest';
import { refusalError } from '../src/refusal-errors';

const LATER = 'later' as unknown as FutureCase;

describe('refusalError for a discriminator refusal a later release adds', () => {
  it('treats a refusal its own release cannot produce as a bug', () => {
    expect(() =>
      refusalError({
        kind: 'discriminatorField',
        key: { kind: 'discriminator', model: 'Pet' },
        fieldName: 'type',
        refusal: { kind: LATER },
      }),
    ).toThrow('A discriminator refusal of kind "later" has no wording.');
  });
});
