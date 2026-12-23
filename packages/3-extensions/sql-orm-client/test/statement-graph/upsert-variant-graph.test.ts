import { ColumnRef } from '@internal/sql-relational-core/ast';
import { describe, expect, it } from 'vitest';
import { createVariantGraph, upsertGraph } from '../../src/statement-graph/collection-graphs';
import type { Graph } from '../../src/statement-graph/graph';
import { Insert } from '../../src/statement-graph/insert';
import { valuesOf } from '../../src/statement-graph/own-values';
import { ownTableVariantOf } from '../../src/statement-graph/storage-rows';
import type { CollectionState } from '../../src/types';
import { createCollectionFor, withoutCapabilityKeys } from '../collection-fixtures';
import { buildMixedPolyContract, buildTestContextFromContract } from '../helpers';
import { updateDefaultsPoly } from '../update-defaults-poly';
import { printGraph } from './print-graph';

const { context, tasks } = updateDefaultsPoly();
const features = tasks.variant('feature');

const create = { id: 4, title: 'Dark mode', priority: 1, estimate: 5, label: 'ui' };

function targetOf({ state }: { readonly state: CollectionState }) {
  return { context, state, modelName: 'Task', namespaceId: 'public' };
}

function print(graph: Graph): string {
  graph.removeUnreadFinds();
  return printGraph(graph);
}

function insertsOf(graph: Graph) {
  return graph.nodes().flatMap(([, node]) =>
    node instanceof Insert
      ? node.asts.map((ast) => {
          const action = ast.onConflict?.action;
          return {
            table: ast.table.name,
            creates: valuesOf(ast.rows[0] ?? {}),
            updates: action?.kind === 'do-update-set' ? action.set : undefined,
          };
        })
      : [],
  );
}

describe('upsert() on a variant stored in its own table', () => {
  it('upserts the base row, checks that it is a row of the variant, then upserts the variant row by its key', () => {
    expect(
      print(upsertGraph(targetOf(features), create, { priority: 2 }, ['id'])),
    ).toMatchInlineSnapshot(`
      "n1 Insert tasks on conflict (id) do update
      n2 WrittenRowCheck tasks where type = 'feature' by (id) for upsert <- Rows n1
      n3 Insert features on conflict (id) do update <- PayloadData n1 (id->id)
      n4 FindByKeys tasks by (id) for upsert <- Rows n1
      result: n4"
    `);
  });

  it('with a filter, checks the row the conflict values match first and the row it wrote last', () => {
    const filtered = features.where({ priority: 1 });
    expect(
      print(upsertGraph(targetOf(filtered), create, { title: 'X' }, ['id'])),
    ).toMatchInlineSnapshot(`
      "n1 ExistingRowCheck tasks for update for upsert
      n2 Insert tasks on conflict (id) do update
      n3 WrittenRowCheck tasks where type = 'feature' by (id) for upsert <- Rows n2
      n4 Insert features on conflict (id) do update <- PayloadData n2 (id->id)
      n5 WrittenRowCheck tasks where type = 'feature' and features.priority = 1 by (id) for upsert <- Rows n2
      n6 FindByKeys tasks by (id) for upsert <- Rows n2
      result: n6"
    `);
  });

  it('gives each table its own create values, as create() does, also for two fields whose columns share a name', () => {
    const target = targetOf(features);
    const ownTableVariant = ownTableVariantOf(target);
    if (ownTableVariant === undefined) throw new Error('Feature is stored in its own table');
    const createsOf = (graph: Graph) => insertsOf(graph).map(({ creates }) => creates);
    const each = [
      { id: 4, title: 'Dark mode', type: 'feature', updated_at: expect.any(Date) },
      { priority: 1, estimate: 5, title: 'ui', updated_at: expect.any(Date) },
    ];
    expect({
      upsert: createsOf(upsertGraph(target, create, {}, ['id'])),
      create: createsOf(
        createVariantGraph(
          target,
          ownTableVariant,
          [{ scalarData: create, relationMutations: [], variantRelationMutations: [] }],
          'create',
        ),
      ),
    }).toEqual({ upsert: each, create: each });
  });

  it('updates both tables for a field of either, and assigns each key its own value when nothing is updated', () => {
    const updatesOf = (data: Record<string, unknown>) =>
      insertsOf(upsertGraph(targetOf(features), create, data, ['id'])).map(({ table, updates }) => [
        table,
        Object.keys(updates ?? {}),
      ]);
    expect({
      base: updatesOf({ title: 'X' }),
      variant: updatesOf({ priority: 2 }),
      nothing: updatesOf({}),
    }).toEqual({
      base: [
        ['tasks', ['title', 'updated_at']],
        ['features', ['updated_at']],
      ],
      variant: [
        ['tasks', ['updated_at']],
        ['features', ['priority', 'updated_at']],
      ],
      nothing: [
        ['tasks', ['type']],
        ['features', ['id']],
      ],
    });
  });

  it('assigns the stored discriminator, not a key column, when nothing in the base table is updated', () => {
    const contract = buildMixedPolyContract();
    const narrowed = createCollectionFor('Task' as never, contract).collection.variant(
      'feature' as never,
    ) as { readonly state: CollectionState };
    const target = {
      context: buildTestContextFromContract(contract),
      state: narrowed.state,
      modelName: 'Task',
      namespaceId: 'public',
    };
    const updates = insertsOf(
      upsertGraph(target, { title: 'Dark mode', priority: 1 }, { priority: 2 }, ['id']),
    ).map((insert) => [insert.table, insert.updates]);
    expect(updates).toEqual([
      ['tasks', { type: ColumnRef.of('tasks', 'type') }],
      ['features', { priority: expect.objectContaining({ value: 2 }) }],
    ]);
  });

  it('is refused without db.returning, which gives the key of the base row', () => {
    const contract = withoutCapabilityKeys(context.contract as never, ['returning']) as never;
    expect(() =>
      upsertGraph(
        { ...targetOf(features), context: { ...context, contract } },
        create,
        { priority: 2 },
        ['id'],
      ),
    ).toThrow(
      expect.objectContaining({
        code: 'ORM.CAPABILITY_MISSING',
        message: expect.stringContaining(
          '`upsert()` on variant "Feature" of model "Task" is unavailable',
        ),
        meta: { capability: 'returning', method: 'upsert()', model: 'Task', variant: 'feature' },
      }),
    );
  });
});
