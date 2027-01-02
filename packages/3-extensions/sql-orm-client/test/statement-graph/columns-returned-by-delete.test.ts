import { describe, expect, it } from 'vitest';
import { columnsReturnedByDelete } from '../../src/statement-graph/skipped-steps';
import { createCollectionFor } from '../collection-fixtures';
import { getTestContract } from '../helpers';

const users = createCollectionFor('User').collection.where({ name: 'Ada' }).select('id');

describe('the columns a delete returns in place of its lookup', () => {
  it('are those of the lookup when the call deletes every row that matches its condition', () => {
    const columns = columnsReturnedByDelete(getTestContract(), 'User', users.state, {
      everyMatch: true,
    });

    expect(columns?.map(({ alias }) => alias)).toEqual(['id']);
  });

  it('are none when the call deletes only one of the rows that match, so that its lookup stays', () => {
    expect(
      columnsReturnedByDelete(getTestContract(), 'User', users.state, { everyMatch: false }),
    ).toBeUndefined();
  });
});
