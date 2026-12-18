import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import { describe, expect, it } from 'vitest';
import { createCollectionTables } from '../../src/collection-tables';
import { parseMutationInput } from '../../src/relation-mutations';
import {
  createAllGraph,
  createAllVariantGraph,
  createGraph,
  upsertGraph,
} from '../../src/statement-graph/collection-graphs';
import type { Graph } from '../../src/statement-graph/graph';
import { mtiCreateContextOf } from '../../src/statement-graph/storage-rows';
import type { RelationMutator } from '../../src/types';
import { createCollectionFor, relatedCollectionOf } from '../collection-fixtures';
import { buildMixedPolyContract, buildTestContextFromContract, getTestContext } from '../helpers';
import { generatedContext } from './generated-keys-contract';
import { printGraph } from './print-graph';

type Mutator = RelationMutator<Contract<SqlStorage>, string>;

const ada = { id: 1, name: 'Ada', email: 'ada@example.com' };
const grace = { id: 2, name: 'Grace', email: 'grace@example.com' };

function lines(...printed: string[]): string {
  return printed.join('\n');
}

function asRun(graph: Graph): string {
  graph.removeUnreadFinds();
  return printGraph(graph);
}

function usersWhere(context = getTestContext(), filtered = true) {
  const users = createCollectionFor('User', context.contract).collection;
  const state = (filtered ? users.where({ name: 'Ada' }) : users).state;
  return { context, state, modelName: 'User', namespaceId: 'public' };
}

function parsed(context: ReturnType<typeof getTestContext>, data: Record<string, unknown>) {
  return parseMutationInput(
    context.contract,
    'public',
    'User',
    data as never,
    relatedCollectionOf(context),
  );
}

describe('a write through a filtered collection checks the rows it wrote against the filter', () => {
  it('create() reads the row it wrote back by its key with the filter', () => {
    const context = getTestContext();
    expect(asRun(createGraph(usersWhere(context), parsed(context, ada)))).toBe(
      lines(
        'n1 Insert users',
        "n2 FilterCheck users where name = 'Ada' by (id) for create <- Rows n1",
        'result: n1',
      ),
    );
  });

  it('createAll() and createAndCount() check every row in one statement', () => {
    const rows = asRun(createAllGraph(usersWhere(), [ada, grace], undefined, 'rows'));
    const count = asRun(createAllGraph(usersWhere(), [ada, grace], undefined, 'count'));
    const check = "n2 FilterCheck users where name = 'Ada' by (id) for createAll <- Rows n1";
    expect({ rows, count }).toEqual({
      rows: lines('n1 Insert users 2 rows', check, 'result: n1'),
      count: lines('n1 Insert users 2 rows', check, 'result: n1'),
    });
  });

  it('create() with relation callbacks checks the row of the model it is called on, after the nested writes', () => {
    const context = getTestContext();
    const graph = createGraph(
      usersWhere(context),
      parsed(context, {
        ...ada,
        posts: (posts: Mutator) => posts.create([{ id: 10, title: 'Hello', views: 0 }]),
      }),
    );
    expect(asRun(graph)).toBe(
      lines(
        'n1 Insert users',
        'n2 Insert posts <- PayloadData n1 (id->user_id)',
        "n3 FilterCheck users where name = 'Ada' by (id) for create <- Rows n1",
        'result: n1',
      ),
    );
  });

  it('upsert() checks, locking it, that the row its conflict values match is inside the filter, then checks the row it wrote', () => {
    expect(asRun(upsertGraph(usersWhere(), ada, { name: 'Ada' }, ['email']))).toBe(
      lines(
        'n1 ExistingRowCheck users for update for upsert',
        'n2 Insert users on conflict (email) do update',
        "n3 FilterCheck users where name = 'Ada' by (email) for upsert <- Rows n2",
        'result: n2',
      ),
    );
  });

  it('upsert() without insertOnConflictTarget checks the row it read back', () => {
    const counters = createCollectionFor('Counter' as never, generatedContext.contract).collection;
    const filtered = (
      counters as never as { where(f: Record<string, unknown>): typeof counters }
    ).where({ label: 'a' });
    const target = {
      context: generatedContext,
      state: filtered.state,
      modelName: 'Counter',
      namespaceId: 'public',
    };
    expect(asRun(upsertGraph(target, { label: 'a', slug: 'a' }, { label: 'a' }, ['slug']))).toBe(
      lines(
        'n1 ExistingRowCheck counters for upsert',
        'n2 Insert counters on conflict do update',
        "n3 FilterCheck counters where label = 'a' by (slug) for upsert <- Rows n2",
        'n4 FindByKeys counters by (slug) for upsert <- Rows n2',
        'result: n4',
      ),
    );
  });

  it('a write through an unfiltered collection adds no check', () => {
    const context = getTestContext();
    expect(asRun(createGraph(usersWhere(context, false), parsed(context, ada)))).toBe(
      lines('n1 Insert users', 'result: n1'),
    );
  });
});

describe('a write through a filtered MTI variant', () => {
  const contract = buildMixedPolyContract();
  const context = buildTestContextFromContract(contract);

  function featuresWhere(filtered: boolean) {
    const tasks = createCollectionFor('Task' as never, contract).collection;
    const features = (tasks as never as { variant(value: string): typeof tasks }).variant(
      'feature',
    );
    const narrowed = filtered
      ? (
          features as never as {
            where(f: (task: { priority: { eq(value: number): unknown } }) => unknown): typeof tasks;
          }
        ).where((task) => task.priority.eq(2))
      : features;
    return { context, state: narrowed.state, modelName: 'Task', namespaceId: 'public' };
  }

  it('checks the rows after both inserts, reading the variant table for a filter on a variant field', () => {
    const collection = featuresWhere(true);
    const mti = mtiCreateContextOf(collection);
    if (mti === undefined) throw new Error('feature is an MTI variant');
    const variantTable = createCollectionTables(contract, 'public', 'Task').variants.get('feature');
    if (variantTable === undefined) throw new Error('feature has a variant table');
    const printed = asRun(
      createAllVariantGraph(collection, variantTable, mti, [{ title: 'Dark mode', priority: 2 }]),
    );
    const checkLine = printed.split('\n').find((line) => line.includes('FilterCheck'));
    expect(checkLine).toMatch(
      /FilterCheck tasks .*features.*priority = 2.* by \(id\) for createAll <- Rows n1/,
    );
    expect(printed.indexOf('Insert features')).toBeLessThan(printed.indexOf('FilterCheck'));
  });

  it("adds no check for the variant's own filter alone", () => {
    const collection = featuresWhere(false);
    const mti = mtiCreateContextOf(collection);
    if (mti === undefined) throw new Error('feature is an MTI variant');
    const variantTable = createCollectionTables(contract, 'public', 'Task').variants.get('feature');
    if (variantTable === undefined) throw new Error('feature has a variant table');
    expect(
      asRun(
        createAllVariantGraph(collection, variantTable, mti, [{ title: 'Dark mode', priority: 2 }]),
      ),
    ).not.toContain('FilterCheck');
  });
});
