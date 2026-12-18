import { describe, expect, it } from 'vitest';
import { capabilityKeysText } from '../src/capability-messages';
import {
  capabilityUnavailableMessage,
  indexNullsOrderUnavailableMessage,
} from '../src/exports/capability-messages';

describe('capabilityKeysText', () => {
  it.each([
    [['db.returning'], '`db.returning`'],
    [['db.returning', 'db.lateral'], '`db.returning` and `db.lateral`'],
    [
      ['db.returning', 'db.lateral', 'db.distinctOn'],
      '`db.returning`, `db.lateral` and `db.distinctOn`',
    ],
  ])('lists %j as %s', (keys, text) => {
    expect(capabilityKeysText(keys)).toBe(text);
  });
});

describe('capabilityUnavailableMessage', () => {
  it('names the feature and the key, and says how to enable it', () => {
    expect(capabilityUnavailableMessage('`upsert()`', ['db.insertOnConflictTarget'])).toBe(
      "`upsert()` is unavailable: your contract declares no dependency on `db.insertOnConflictTarget`. To enable it, add `db.insertOnConflictTarget` to your contract's required capabilities.",
    );
  });

  it('puts the reason between the two sentences', () => {
    expect(
      capabilityUnavailableMessage('`create()`', ['db.returning'], 'It reads back by key.'),
    ).toBe(
      "`create()` is unavailable: your contract declares no dependency on `db.returning`. It reads back by key. To enable it, add `db.returning` to your contract's required capabilities.",
    );
  });

  it('lists several keys', () => {
    expect(capabilityUnavailableMessage('`find()`', ['db.jsonAgg', 'db.lateral'])).toBe(
      "`find()` is unavailable: your contract declares no dependency on `db.jsonAgg` and `db.lateral`. To enable it, add `db.jsonAgg` and `db.lateral` to your contract's required capabilities.",
    );
  });
});

describe('indexNullsOrderUnavailableMessage', () => {
  it('names the field and the key, says why, says to remove nulls, and to add the key only where the database provides it', () => {
    expect(indexNullsOrderUnavailableMessage('Post', 'title')).toBe(
      'The nulls placement of index field "Post.title" needs the capability `db.indexNullsOrder`, which the contract does not require. A database that does not provide it cannot store a nulls placement in an index. Remove `nulls` from the field and keep its direction, or write the plain field if no direction is left. If your database provides `db.indexNullsOrder`, add it to the contract\'s required capabilities instead.',
    );
  });
});
