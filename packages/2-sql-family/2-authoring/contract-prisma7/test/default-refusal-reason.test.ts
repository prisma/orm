import { describe, expect, it } from 'vitest';
import { refusalReason } from '../src/default-refusal-reason';

describe('refusalReason for a default refusal a later release adds', () => {
  it('treats a refusal its own release cannot produce as a bug', () => {
    expect(() => refusalReason({ kind: '%future added value', elementIndex: undefined })).toThrow(
      'A default refusal of kind "%future added value" has no wording.',
    );
  });
});
