import type { FutureCase } from '@internal/utils/types';
import { describe, expect, it } from 'vitest';
import { enumMemberError } from '../src/enum-members';

const LATER = 'later' as unknown as FutureCase;

describe('enumMemberError for a problem a later release adds', () => {
  it('treats a problem its own release cannot produce as a bug', () => {
    expect(() =>
      enumMemberError({ enumName: 'Role', codecId: 'pg/text@1' }, { kind: LATER }, 'its codec'),
    ).toThrow('An enum member problem of kind "later" has no wording.');
  });
});
