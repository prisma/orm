import { describe, expect, it } from 'vitest';
import type { CollectionRowOf, RowType, TypeState } from '../src/collection-types';
import type { CollectionState } from '../src/types';
import { createCollectionFor } from './collection-fixtures';

const invalidStates: ReadonlyArray<{
  name: string;
  value(state: CollectionState): unknown;
}> = [
  { name: 'missing state', value: () => undefined },
  { name: 'filters and includes without tables', value: () => ({ filters: [], includes: [] }) },
  {
    name: 'missing table scope',
    value: (state) => ({ ...state, tables: { ...state.tables, scope: undefined } }),
  },
  {
    name: 'non-callable table scope',
    value: (state) => ({ ...state, tables: { ...state.tables, scope: {} } }),
  },
  {
    name: 'missing root table',
    value: (state) => ({ ...state, tables: { ...state.tables, root: undefined } }),
  },
  {
    name: 'missing variant map',
    value: (state) => ({ ...state, tables: { ...state.tables, variants: undefined } }),
  },
];

describe('include refinement state boundary', () => {
  it.each(invalidStates)('rejects $name before planning or execution', ({ value }) => {
    const { collection, runtime } = createCollectionFor('Post');
    // Reflect exercises the JavaScript boundary without a forged TypeScript state witness.
    expect(() =>
      Reflect.apply(collection.include, collection, [
        'author',
        (author: CollectionStateCarrier) => ({
          modelName: author.modelName,
          namespaceId: author.namespaceId,
          state: value(author.state),
        }),
      ]),
    ).toThrow(expect.objectContaining({ code: 'ORM.INCLUDE_INVALID' }));
    expect(runtime.executions).toEqual([]);
  });

  it('rejects an incomplete scalar state before planning or execution', () => {
    const { collection, runtime } = createCollectionFor('User');
    expect(() =>
      Reflect.apply(collection.include, collection, [
        'posts',
        () => ({
          kind: 'includeScalar',
          fn: 'count',
          state: { filters: [], includes: [] },
        }),
      ]),
    ).toThrow(expect.objectContaining({ code: 'ORM.INCLUDE_INVALID' }));
    expect(runtime.executions).toEqual([]);
  });

  it.each(['rows', 'scalar'])('rejects an incomplete combine %s branch before planning', (kind) => {
    const { collection, runtime } = createCollectionFor('User');
    const state = { filters: [], includes: [] };
    const branch =
      kind === 'rows'
        ? { kind: 'rows', state }
        : { kind: 'scalar', selector: { kind: 'includeScalar', fn: 'count', state } };
    expect(() =>
      Reflect.apply(collection.include, collection, [
        'posts',
        () => ({
          kind: 'includeCombine',
          branches: { result: branch },
        }),
      ]),
    ).toThrow(expect.objectContaining({ code: 'ORM.INCLUDE_INVALID' }));
    expect(runtime.executions).toEqual([]);
  });

  it('preserves the complete plan and row shape from a method-free state carrier', async () => {
    const { collection, runtime } = createCollectionFor('User');
    const projected = collection.select('id').include('posts', (posts) =>
      posts
        .select('title')
        .where((post) => post.views.gt(10))
        .orderBy((post) => post.id.desc())
        .limit(2),
    );
    const carried = collection.select('id').include('posts', (posts) => {
      const selected = posts
        .select('title')
        .where((post) => post.views.gt(10))
        .orderBy((post) => post.id.desc())
        .limit(2);
      // RowType and TypeState are compile-time witnesses with no runtime properties.
      const carrier = {
        ctx: selected.ctx,
        modelName: selected.modelName,
        namespaceId: selected.namespaceId,
        state: selected.state,
      } as Pick<
        typeof selected,
        'ctx' | 'modelName' | 'namespaceId' | 'state' | typeof RowType | typeof TypeState
      >;
      return carrier;
    });
    const rows: CollectionRowOf<typeof carried>[] = [
      { id: 1, posts: [{ title: 'Selected post' }] },
    ];
    runtime.setNextResults([rows, rows]);
    expect(await carried.all()).toEqual(rows);
    expect(await projected.all()).toEqual(rows);
    expect(runtime.executions).toHaveLength(2);
    expect(runtime.executions[0]?.plan.ast).toEqual(runtime.executions[1]?.plan.ast);
    expect(runtime.executions[0]?.plan.params).toEqual(runtime.executions[1]?.plan.params);
  });
});

interface CollectionStateCarrier {
  readonly modelName: string;
  readonly namespaceId: string;
  readonly state: CollectionState;
}
