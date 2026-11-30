import { describe, expect, it } from 'vitest';
import { refusalError } from '../src/refusal-errors';

describe('refusalError for a discriminator refusal a later release adds', () => {
  it('treats a refusal its own release cannot produce as a bug', () => {
    expect(() =>
      refusalError({
        kind: 'discriminatorField',
        key: { kind: 'discriminator', model: 'Pet' },
        fieldName: 'type',
        refusal: { kind: '%future added value' },
      }),
    ).toThrow('A discriminator refusal of kind "%future added value" has no wording.');
  });
});
