import { describe, expect, it } from 'vitest';
import { enumMemberError } from '../src/enum-members';

describe('enumMemberError for a problem a later release adds', () => {
  it('treats a problem its own release cannot produce as a bug', () => {
    expect(() =>
      enumMemberError(
        { enumName: 'Role', codecId: 'pg/text@1' },
        { kind: '%future added value' },
        'its codec',
      ),
    ).toThrow('An enum member problem of kind "%future added value" has no wording.');
  });
});
