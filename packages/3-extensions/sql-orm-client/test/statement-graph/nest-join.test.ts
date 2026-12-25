import { ColumnRef, ProjectionItem } from '@internal/sql-relational-core/ast';
import { describe, expect, it } from 'vitest';
import type { NodeId, StorageRow } from '../../src/statement-graph/edge';
import { type Nest, NestJoin } from '../../src/statement-graph/nest-join';
import { WholeRows } from '../../src/statement-graph/whole-rows';
import { recordingRun } from './statements';

const posts: Nest = {
  name: 'posts',
  by: { identity: ['id'] },
  parentKey: ['__prisma_parent_key_0'],
};
const profile: Nest = {
  name: 'profile',
  by: { identity: ['id'] },
  parentKey: ['__prisma_parent_key_0'],
};

const customerId = ProjectionItem.of('customer_id', ColumnRef.of('orders', 'customer_id'));

async function joined(
  nest: NestJoin,
  left: readonly StorageRow[],
  children: readonly (readonly StorageRow[])[] | null,
): Promise<unknown> {
  return nest.execute({ left, children }, recordingRun());
}

describe('NestJoin', () => {
  it('attaches to each parent the child rows whose parent key is its identity, in child order', async () => {
    const parents = [{ id: 1 }, { id: 2 }, { id: 3 }];
    const children = [
      { __prisma_parent_key_0: 2, title: 'b1' },
      { __prisma_parent_key_0: 1, title: 'a1' },
      { __prisma_parent_key_0: 2, title: 'b2' },
    ];

    expect(await joined(new NestJoin([posts]), parents, [children])).toEqual([
      { id: 1, posts: [{ __prisma_parent_key_0: 1, title: 'a1' }] },
      {
        id: 2,
        posts: [
          { __prisma_parent_key_0: 2, title: 'b1' },
          { __prisma_parent_key_0: 2, title: 'b2' },
        ],
      },
      { id: 3, posts: [] },
    ]);
  });

  it('attaches the rows of each include under its own name', async () => {
    const parents = [{ id: 1 }];

    expect(
      await joined(new NestJoin([posts, profile]), parents, [
        [{ __prisma_parent_key_0: 1, title: 'a' }],
        [{ __prisma_parent_key_0: 1, bio: 'b' }],
      ]),
    ).toEqual([
      {
        id: 1,
        posts: [{ __prisma_parent_key_0: 1, title: 'a' }],
        profile: [{ __prisma_parent_key_0: 1, bio: 'b' }],
      },
    ]);
  });

  it('matches a composite identity on every part', async () => {
    const composite: Nest = {
      name: 'members',
      by: { identity: ['tenant', 'id'] },
      parentKey: ['__prisma_parent_key_0', '__prisma_parent_key_1'],
    };
    const parents = [
      { tenant: 'a', id: 1 },
      { tenant: 'b', id: 1 },
    ];
    const children = [{ __prisma_parent_key_0: 'b', __prisma_parent_key_1: 1, name: 'x' }];

    expect(await joined(new NestJoin([composite]), parents, [children])).toEqual([
      { tenant: 'a', id: 1, members: [] },
      { tenant: 'b', id: 1, members: children },
    ]);
  });

  it('matches keys that decode to equal values but are different objects', async () => {
    const parents = [{ id: 10n }];
    const children = [{ __prisma_parent_key_0: 10n, title: 'a' }];

    expect(await joined(new NestJoin([posts]), parents, [children])).toEqual([
      { id: 10n, posts: children },
    ]);
  });

  it('attaches the rows of a numbered key to every parent that holds the key, and none to a parent with a null in it', async () => {
    const customer: Nest = {
      name: 'customer',
      by: { numbered: [{ decoded: customerId, raw: customerId }] },
      parentKey: ['__prisma_parent_key_0'],
    };
    const ada = { __prisma_parent_key_0: 0, name: 'Ada' };
    const bob = { __prisma_parent_key_0: 1, name: 'Bob' };

    expect(
      await joined(
        new NestJoin([customer]),
        [7, null, 9, 7].map((customer_id) => ({ customer_id })),
        [[ada, bob]],
      ),
    ).toEqual([
      { customer_id: 7, customer: [ada] },
      { customer_id: null, customer: [] },
      { customer_id: 9, customer: [bob] },
      { customer_id: 7, customer: [ada] },
    ]);
  });

  it('gives parents that share a key values of their own', async () => {
    const nest: Nest = {
      name: 'refs',
      by: { numbered: [{ decoded: customerId, raw: customerId }] },
      parentKey: ['n'],
    };
    const ref = {
      n: 0,
      json: { list: [{ x: 1 }] },
      at: new Date(5),
      token: new Uint8Array([1, 2]),
      nested: [{ json: { y: 1 } }],
    };

    const [first, second] = (await joined(
      new NestJoin([nest]),
      [{ customer_id: 7 }, { customer_id: 7 }],
      [[ref]],
    )) as [{ refs: (typeof ref)[] }, { refs: (typeof ref)[] }];

    expect(second).toEqual(first);
    const [a, b] = [first.refs[0], second.refs[0]];
    for (const part of [
      [a, b],
      [a?.json, b?.json],
      [a?.json.list[0], b?.json.list[0]],
      [a?.at, b?.at],
      [a?.token, b?.token],
      [a?.nested[0]?.json, b?.nested[0]?.json],
    ]) {
      expect(part[1]).not.toBe(part[0]);
    }
  });

  it('gives no rows for no parents', async () => {
    expect(await joined(new NestJoin([posts]), [], [[{ __prisma_parent_key_0: 1 }]])).toEqual([]);
  });
});

describe('WholeRows', () => {
  it('passes the source row whole, with the lists a NestJoin attached', () => {
    const row = { id: 1, posts: [{ id: 2 }] };
    expect(new WholeRows(0 as NodeId).output(row)).toBe(row);
  });
});
