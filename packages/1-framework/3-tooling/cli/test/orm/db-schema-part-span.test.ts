import { describe, expect, it } from 'vitest';
import { partSpan } from '../../src/orm/db/schema-part-span';

describe('partSpan', () => {
  it('tones a part by its role', () => {
    expect(partSpan({ text: 'users', role: 'name' })).toEqual({
      text: 'users',
      tone: 'identifier',
    });
  });

  it.each(['caption', 'constructor', 'toString'])(
    'gives a part of the role %s, which this release does not tone, no tone',
    (role) => {
      expect(partSpan({ text: 'users', role })).toEqual({ text: 'users' });
    },
  );
});
