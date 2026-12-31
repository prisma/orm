import { boolColumn, int4Column } from '@internal/adapter-postgres/column-types';
import { ColumnRef, OrderByItem } from '@internal/sql-relational-core/ast';
import { describe, expect, it } from 'vitest';
import { Collection } from '../src/collection';
import { defineContract, field, model } from './contract-builder';
import { buildTestContextFromContract, createMockRuntime } from './helpers';

const Account = model('Account', {
  fields: {
    id: field.column(int4Column).id(),
    active: field.column(boolColumn),
  },
}).sql({ table: 'accounts' });

const contract = defineContract({ models: { Account } });

function accounts() {
  const runtime = createMockRuntime();
  const collection = new Collection(
    { runtime, context: buildTestContextFromContract(contract) },
    'Account',
    { namespaceId: 'public' },
  );
  return { collection, runtime };
}

function orderByItemsIn(node: unknown, found: OrderByItem[] = []): OrderByItem[] {
  if (node instanceof OrderByItem) {
    found.push(node);
  }
  if (node !== null && typeof node === 'object') {
    for (const value of Object.values(node)) {
      orderByItemsIn(value, found);
    }
  }
  return found;
}

describe('ordering by a boolean field', () => {
  it('orders by the boolean column in the executed plan', async () => {
    const { collection, runtime } = accounts();
    const rows = await collection
      .select('id', 'active')
      .orderBy([(account) => account.active.desc(), (account) => account.id.asc()])
      .all();

    expect(rows).toEqual([]);
    expect(orderByItemsIn(runtime.executions[0]?.plan.ast)).toEqual([
      OrderByItem.desc(ColumnRef.of('accounts', 'active')),
      OrderByItem.asc(ColumnRef.of('accounts', 'id')),
    ]);
  });
});
