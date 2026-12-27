import { charColumn, int4Column, textColumn } from '@internal/adapter-postgres/column-types';
import { createPostgresAdapter } from '@internal/adapter-postgres/test';
import type { Contract } from '@internal/contract/types';
import { sql } from '@internal/sql-contract/sql-expression';
import type { SqlStorage } from '@internal/sql-contract/types';
import { describe, expect, it } from 'vitest';
import { deriveParamsFromAst } from '../../src/query-plan-meta';
import { parseMutationInput } from '../../src/relation-mutations';
import {
  createAllGraph,
  createGraph,
  createVariantGraph,
  upsertGraph,
} from '../../src/statement-graph/collection-graphs';
import { ExistingRowCheck } from '../../src/statement-graph/existing-row-check';
import type { Graph } from '../../src/statement-graph/graph';
import { ownTableVariantOf } from '../../src/statement-graph/storage-rows';
import { WrittenRowCheck } from '../../src/statement-graph/written-row-check';
import type { RelationMutator } from '../../src/types';
import { createCollectionFor, relatedCollectionOf } from '../collection-fixtures';
import { defineContract, field, model } from '../contract-builder';
import {
  buildMixedPolyContract,
  buildTestContextFromContract,
  getTestContext,
  statedCapabilities,
  withCapabilities,
} from '../helpers';
import { generatedContext } from './generated-keys-contract';
import { printGraph } from './print-graph';

type Mutator = RelationMutator<Contract<SqlStorage>, string>;

const ada = { id: 1, name: 'Ada', email: 'ada@example.com' };
const grace = { id: 2, name: 'Grace', email: 'grace@example.com' };

function scalars(scalarData: Record<string, unknown>) {
  return { scalarData, relationMutations: [], variantRelationMutations: [] };
}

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
        "n2 WrittenRowCheck users where name = 'Ada' by (id) for create <- Rows n1",
        'result: n1',
      ),
    );
  });

  it('createAll() and createAndCount() check every row in one statement', () => {
    const rows = asRun(createAllGraph(usersWhere(), [ada, grace], undefined, 'rows'));
    const count = asRun(createAllGraph(usersWhere(), [ada, grace], undefined, 'count'));
    const check = "n2 WrittenRowCheck users where name = 'Ada' by (id) for createAll <- Rows n1";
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
        "n3 WrittenRowCheck users where name = 'Ada' by (id) for create <- Rows n1",
        'result: n1',
      ),
    );
  });

  it('upsert() locks the row it reads with the filter as it locks the row it reads by key', () => {
    const graph = upsertGraph(usersWhere(), ada, { name: 'Ada' }, ['email']);
    const check = graph.nodes().find(([, node]) => node instanceof ExistingRowCheck)?.[1];
    if (!(check instanceof ExistingRowCheck)) throw new Error('upsert has an existing-row check');
    expect({
      existing: check.existing.locking?.map(({ strength, of }) => ({ strength, of })),
      inside: check.inside.locking?.map(({ strength, of }) => ({ strength, of })),
    }).toEqual({
      existing: [{ strength: 'forUpdate', of: ['users'] }],
      inside: [{ strength: 'forUpdate', of: ['users'] }],
    });
  });

  it('upsert() checks, locking it, that the row its conflict values match is inside the filter, then checks the row it wrote', () => {
    expect(asRun(upsertGraph(usersWhere(), ada, { name: 'Ada' }, ['email']))).toBe(
      lines(
        'n1 ExistingRowCheck users for update for upsert',
        'n2 Insert users on conflict (email) do update',
        "n3 WrittenRowCheck users where name = 'Ada' by (id) for upsert <- Rows n2",
        'result: n2',
      ),
    );
  });

  it('upsert() applies a partial index predicate in the existing-row check queries', () => {
    const contract = withCapabilities(generatedContext.contract, [
      ...generatedContext.contract.requiredCapabilities,
      ...statedCapabilities.perRelation,
      'db.insertOnConflictTarget',
    ]);
    const context = buildTestContextFromContract(contract);
    const collection = createCollectionFor('PartlyCodedCounter' as never, contract).collection;
    const state = (
      collection as never as { where(f: Record<string, unknown>): typeof collection }
    ).where({ code: 'x' } as never).state;
    const graph = upsertGraph(
      { context, state, modelName: 'PartlyCodedCounter', namespaceId: 'public' },
      { slug: 's', code: 'x' },
      { slug: 't' },
      ['code'],
    );
    const check = graph.nodes().find(([, node]) => node instanceof ExistingRowCheck)?.[1];
    if (!(check instanceof ExistingRowCheck)) throw new Error('upsert has an existing-row check');
    const adapter = createPostgresAdapter();
    const postgresContract = contract as never;
    const existingSql = adapter.lower(check.existing, {
      contract: postgresContract,
      params: deriveParamsFromAst(check.existing).params,
    }).sql;
    const insideSql = adapter.lower(check.inside, {
      contract: postgresContract,
      params: deriveParamsFromAst(check.inside).params,
    }).sql;

    expect(existingSql).toContain('"partly_coded_counters"."code" = $1 AND ((code <> \'\'))');
    expect(existingSql).toContain('"__proposed_row"');
    expect(insideSql).toContain('"__partial_index_row"');
    expect(insideSql).toContain("(code <> '')");
    expect(insideSql).toContain('FOR UPDATE OF "partly_coded_counters"');
  });

  it('upsert() evaluates the partial predicate for the proposed row and scopes it to the root table in joined checks', () => {
    const ActiveCode = model('ActiveCode', {
      fields: {
        id: field.column(int4Column).id(),
        code: field.column(textColumn),
        active: field.column(int4Column),
      },
    }).sql(({ cols, constraints }) => ({
      table: 'active_codes',
      indexes: [constraints.index([cols.code], { unique: true, where: sql`active = 1` })],
    }));
    const defined = defineContract({ models: { ActiveCode } });
    const contract = withCapabilities(defined, [
      ...defined.requiredCapabilities,
      ...statedCapabilities.perRelation,
      'db.insertOnConflictTarget',
      'conn.interactiveTransactions',
    ]);
    const context = buildTestContextFromContract(contract);
    const collection = createCollectionFor('ActiveCode' as never, contract).collection;
    const state = (
      collection as never as { where(f: Record<string, unknown>): typeof collection }
    ).where({ code: 'x' } as never).state;
    const graph = upsertGraph(
      { context, state, modelName: 'ActiveCode', namespaceId: 'public' },
      { id: 1, code: 'x', active: 0 },
      { active: 0 },
      ['code'],
    );
    const check = graph.nodes().find(([, node]) => node instanceof ExistingRowCheck)?.[1];
    if (!(check instanceof ExistingRowCheck)) throw new Error('upsert has an existing-row check');
    const adapter = createPostgresAdapter();
    const existing = adapter.lower(check.existing, {
      contract: contract as never,
      params: deriveParamsFromAst(check.existing).params,
    });
    const inside = adapter.lower(check.inside, {
      contract: contract as never,
      params: deriveParamsFromAst(check.inside).params,
    });

    expect(existing.sql).toContain('"__proposed_row"');
    expect(existing.sql).toContain(' AS int4)');
    expect(existing.params).toContainEqual({ kind: 'literal', value: 0 });
    expect(inside.sql).toContain('"__partial_index_row"');
    expect(inside.sql).toContain('EXISTS (SELECT');
    expect(inside.sql).not.toMatch(/WHERE[^()]*\(active = 1\)/);
  });

  it('upsert() evaluates a SQL function default for the proposed row instead of NULL', () => {
    const GeneratedToken = model('GeneratedToken', {
      fields: {
        id: field.column(int4Column).id(),
        code: field.column(textColumn),
        token: field.column(textColumn).default(sql`gen_random_uuid()`),
      },
    }).sql(({ cols, constraints }) => ({
      table: 'generated_tokens',
      indexes: [constraints.index([cols.code], { unique: true, where: sql`token IS NULL` })],
    }));
    const defined = defineContract({ models: { GeneratedToken } });
    const contract = withCapabilities(defined, [
      ...defined.requiredCapabilities,
      ...statedCapabilities.perRelation,
      'db.insertOnConflictTarget',
      'conn.interactiveTransactions',
    ]);
    const context = buildTestContextFromContract(contract);
    const collection = createCollectionFor('GeneratedToken' as never, contract).collection;
    const state = (
      collection as never as { where(f: Record<string, unknown>): typeof collection }
    ).where({ code: 'x' } as never).state;
    const graph = upsertGraph(
      { context, state, modelName: 'GeneratedToken', namespaceId: 'public' },
      { id: 1, code: 'x' },
      { code: 'x' },
      ['code'],
    );
    const check = graph.nodes().find(([, node]) => node instanceof ExistingRowCheck)?.[1];
    if (!(check instanceof ExistingRowCheck)) throw new Error('upsert has an existing-row check');
    const adapter = createPostgresAdapter();
    const existing = adapter.lower(check.existing, {
      contract: contract as never,
      params: deriveParamsFromAst(check.existing).params,
    });

    expect(existing.sql).toContain('gen_random_uuid()');
    expect(existing.sql).toContain('AS text) AS "token"');
    expect(existing.sql).not.toContain('CAST(NULL AS text) AS "token"');
  });

  it('upsert() casts proposed-row values to full char length and native enum types', () => {
    const aalLevelColumn = {
      codecId: 'pg/enum@1',
      typeParams: { typeName: 'auth.aal_level' },
    } as const;
    const CodedLevel = model('CodedLevel', {
      fields: {
        id: field.column(int4Column).id(),
        code: field.column(charColumn(2)),
        status: field.column(aalLevelColumn),
      },
    }).sql(({ cols, constraints }) => ({
      table: 'coded_levels',
      indexes: [
        constraints.index([cols.code, cols.status], {
          unique: true,
          where: sql`code = 'AB' AND status = 'aal2'`,
        }),
      ],
    }));
    const defined = defineContract({ models: { CodedLevel } });
    const contract = withCapabilities(defined, [
      ...defined.requiredCapabilities,
      ...statedCapabilities.perRelation,
      'db.insertOnConflictTarget',
      'conn.interactiveTransactions',
    ]);
    const context = buildTestContextFromContract(contract);
    const collection = createCollectionFor('CodedLevel' as never, contract).collection;
    const state = (
      collection as never as { where(f: Record<string, unknown>): typeof collection }
    ).where({ code: 'AB' } as never).state;
    const graph = upsertGraph(
      { context, state, modelName: 'CodedLevel', namespaceId: 'public' },
      { id: 1, code: 'AB', status: 'aal2' },
      { status: 'aal2' },
      ['code', 'status'],
    );
    const check = graph.nodes().find(([, node]) => node instanceof ExistingRowCheck)?.[1];
    if (!(check instanceof ExistingRowCheck)) throw new Error('upsert has an existing-row check');
    const adapter = createPostgresAdapter();
    const existing = adapter.lower(check.existing, {
      contract: contract as never,
      params: deriveParamsFromAst(check.existing).params,
    });

    expect(existing.sql).toContain('AS char(2)) AS "code"');
    expect(existing.sql).toContain('AS "auth"."aal_level") AS "status"');
    expect(existing.sql).not.toContain('AS enum)');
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
        "n3 WrittenRowCheck counters where label = 'a' by (slug) for upsert <- Rows n2",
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
    const ownTableVariant = ownTableVariantOf(collection);
    if (ownTableVariant === undefined) throw new Error('feature is an MTI variant');
    const printed = asRun(
      createVariantGraph(
        collection,
        ownTableVariant,
        [scalars({ title: 'Dark mode', priority: 2 })],
        'createAll',
      ),
    );
    const checkLine = printed.split('\n').find((line) => line.includes('WrittenRowCheck'));
    expect(checkLine).toMatch(
      /WrittenRowCheck tasks .*features.*priority = 2.* by \(id\) for createAll <- Rows n1/,
    );
    expect(printed.indexOf('Insert features')).toBeLessThan(printed.indexOf('WrittenRowCheck'));
  });

  it('checks every row after all the inserts of a createAll(), so a later row cannot move an earlier one out of the filter unchecked', () => {
    const collection = featuresWhere(true);
    const ownTableVariant = ownTableVariantOf(collection);
    if (ownTableVariant === undefined) throw new Error('feature is an MTI variant');
    const printed = asRun(
      createVariantGraph(
        collection,
        ownTableVariant,
        [scalars({ title: 'Dark mode', priority: 2 }), scalars({ title: 'Export', priority: 2 })],
        'createAll',
      ),
    ).split('\n');
    const lastInsert = printed.map((line) => line.includes(' Insert ')).lastIndexOf(true);
    const firstCheck = printed.findIndex((line) => line.includes('WrittenRowCheck'));
    expect({
      checks: printed.filter((line) => line.includes('WrittenRowCheck')).length,
      checksAfterInserts: firstCheck > lastInsert,
    }).toEqual({ checks: 2, checksAfterInserts: true });
  });

  it("adds no check for the variant's own filter alone", () => {
    const collection = featuresWhere(false);
    const ownTableVariant = ownTableVariantOf(collection);
    if (ownTableVariant === undefined) throw new Error('feature is an MTI variant');
    expect(
      asRun(
        createVariantGraph(
          collection,
          ownTableVariant,
          [scalars({ title: 'Dark mode', priority: 2 })],
          'createAll',
        ),
      ),
    ).not.toContain('WrittenRowCheck');
  });
});

describe('a filtered upsert on a nullable unique conflict column', () => {
  const Shipment = model('Shipment', {
    fields: {
      id: field.column(int4Column).id(),
      orderId: field.column(int4Column).optional().unique(),
      batch: field.column(int4Column),
    },
  });
  const defined = defineContract({ models: { Shipment } });
  const shipments = withCapabilities(defined, [
    ...defined.requiredCapabilities,
    'conn.interactiveTransactions',
  ]);

  function filtered(contract: Contract<SqlStorage>) {
    const context = buildTestContextFromContract(contract);
    const collection = createCollectionFor('Shipment' as never, contract).collection;
    const state = (
      collection as never as { where(f: Record<string, unknown>): typeof collection }
    ).where({ batch: 1 }).state;
    return { context, state, modelName: 'Shipment', namespaceId: 'public' };
  }

  it('checks the row by the identity the upsert returns, so a null conflict value is checked too', () => {
    const printed = asRun(
      upsertGraph(filtered(shipments), { id: 1, orderId: null, batch: 1 }, { batch: 1 }, [
        'orderId',
      ]),
    );
    expect(printed.split('\n').filter((line) => line.includes('WrittenRowCheck'))).toEqual([
      'n3 WrittenRowCheck Shipment where batch = 1 by (id) for upsert <- Rows n2',
    ]);
  });

  it('without db.returning, reads back by the conflict values, and refuses a null one before any statement', () => {
    const withoutReturning = withCapabilities(shipments, [
      ...statedCapabilities.withoutReturning,
      'conn.interactiveTransactions',
    ]);
    const upsert = (orderId: number | null) =>
      upsertGraph(filtered(withoutReturning), { id: 1, orderId, batch: 1 }, { batch: 1 }, [
        'orderId',
      ]);

    expect(asRun(upsert(5))).toContain(
      'WrittenRowCheck Shipment where batch = 1 by (orderId) for upsert',
    );
    expect(() => upsert(null)).toThrow(
      expect.objectContaining({
        code: 'ORM.OPERATION_UNSUPPORTED',
        meta: { method: 'upsert()', model: 'Shipment', reason: 'null-conflict-value' },
      }),
    );
  });
});

describe('a filtered upsert on a model without an identity', () => {
  const Reading = model('Reading', {
    fields: {
      sensor: field.column(int4Column).optional().unique(),
      batch: field.column(int4Column),
    },
  });
  const defined = defineContract({ models: { Reading } });
  const readings = withCapabilities(defined, [
    ...defined.requiredCapabilities,
    'conn.interactiveTransactions',
  ]);

  it('selects the conflict columns it reads the row back by', () => {
    const context = buildTestContextFromContract(readings);
    const collection = createCollectionFor('Reading' as never, readings).collection;
    const state = (
      collection as never as { where(f: Record<string, unknown>): typeof collection }
    ).where({ batch: 1 }).state;
    const graph = upsertGraph(
      { context, state, modelName: 'Reading', namespaceId: 'public' },
      { sensor: 5, batch: 1 },
      { batch: 1 },
      ['sensor'],
    );

    const checks = graph
      .nodes()
      .flatMap(([, node]) => (node instanceof WrittenRowCheck ? [node] : []));
    expect(checks.map((check) => check.ast.projection.map((item) => item.alias))).toEqual([
      ['sensor'],
    ]);
  });
});
