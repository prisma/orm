import { describe, expect, it } from 'vitest';
import { taggedLiteralFailure } from '../src/tagged-literal-failure';

describe('why a tagged literal has no written value', () => {
  it('reports each reason of this release with its code', () => {
    expect([taggedLiteralFailure('nul'), taggedLiteralFailure('too-large')]).toEqual([
      {
        code: 'PSL_TAGGED_LITERAL_NUL',
        message: 'Tagged literals must not contain NUL characters.',
      },
      { code: 'PSL_TAGGED_LITERAL_TOO_LARGE', message: 'Tagged literal exceeds 65536 bytes.' },
    ]);
  });

  it('treats a reason its own release cannot produce as a bug', () => {
    expect(() => taggedLiteralFailure('unpaired-surrogate')).toThrow(
      'A tagged literal failed to canonicalize for the reason "unpaired-surrogate".',
    );
  });
});
