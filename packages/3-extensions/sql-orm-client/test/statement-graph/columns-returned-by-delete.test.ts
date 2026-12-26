import { describe, expect, it } from 'vitest';
import { deleteAllGraph } from '../../src/statement-graph/collection-graphs';
import { columnsReturnedByDelete } from '../../src/statement-graph/skipped-steps';
import { createCollectionFor } from '../collection-fixtures';
import { getTestContract, statedCapabilities, withCapabilities } from '../helpers';

const contracts = [
  ['with RETURNING', getTestContract()],
  ['without RETURNING', withCapabilities(getTestContract(), statedCapabilities.withoutReturning)],
] as const;

const users = createCollectionFor('User').collection.where({ name: 'Ada' }).select('id');
const afterAda = users.orderBy((user) => user.name.asc()).cursor({ name: 'Ada' });

describe('the columns a delete returns in place of its lookup', () => {
  it('are those of the lookup when the call deletes every row that matches its condition', () => {
    const columns = columnsReturnedByDelete(getTestContract(), 'User', users.state, true);

    expect(columns?.map(({ alias }) => alias)).toEqual(['id']);
  });

  it('are none when the call deletes only one of the rows that match, so that its lookup stays', () => {
    expect(columnsReturnedByDelete(getTestContract(), 'User', users.state, false)).toBeUndefined();
  });

  it.each(contracts)('are refused for every matching row after a cursor, %s', (_, contract) => {
    expect(() => columnsReturnedByDelete(contract, 'User', afterAda.state, true)).toThrow(
      'a delete of every matching row has a cursor',
    );
  });

  it.each(contracts)('do not let deleteAll() be planned with a cursor, %s', (_, contract) => {
    const { context } = createCollectionFor('User', contract).collection.ctx;
    const collection = {
      context,
      namespaceId: 'public',
      modelName: 'User',
      state: afterAda.state,
    };

    expect(() => deleteAllGraph(collection, 'rows')).toThrow(
      'a delete of every matching row has a cursor',
    );
  });
});
