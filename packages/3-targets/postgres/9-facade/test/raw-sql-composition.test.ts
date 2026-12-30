import { postgresRawCodecInferer } from '@internal/adapter-postgres/test';
import { sql } from '@internal/sql-builder/runtime';
import type { AnyExpression } from '@internal/sql-relational-core/ast';
import { AggregateExpr, BinaryExpr, ColumnRef, RawExpr } from '@internal/sql-relational-core/ast';
import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import type { Expression, ScopeField } from '@internal/sql-relational-core/expression';
import { describe, expect, it } from 'vitest';
import type { Contract } from './fixtures/namespaced-contract';

// These cases exercise the raw-SQL tag, not aggregate resolution, so the stub
// contributes only what the one count() call among them needs.
const countOnlyAggregates = {
  resolve: (operation: string) =>
    operation === 'count'
      ? {
          operation,
          output: { codecId: 'pg/int8@1' },
          nullable: false as const,
          emptyResultWire: '0',
          lower: undefined,
        }
      : undefined,
  values: function* () {
    yield {
      operation: 'count',
      input: { kind: 'any' as const },
      output: { kind: 'codec' as const, codecId: 'pg/int8@1' },
      nullable: false as const,
      emptyResultWire: '0',
    };
  },
};

// Stub ExecutionContext used across all composition tests. The concrete fixture
// contract gives `sql()` a typed `public` namespace, so the builder surface
// (`db.public.users`) typechecks directly. The wrapper cast stands in for the
// fields the builder never reads at runtime (codecs, operations, types).
function makeStubContext(): ExecutionContext<Contract> {
  return {
    contract: {
      requiredCapabilities: [],
      target: 'postgres',
      storage: {
        storageHash: 'raw-sql-composition-core',
        namespaces: {
          public: {
            id: 'public',
            entries: {
              table: {
                users: {
                  columns: {
                    id: { codecId: 'pg/int4@1', nullable: false },
                    name: { codecId: 'pg/text@1', nullable: false },
                    score: { codecId: 'pg/int4@1', nullable: true },
                  },
                  uniques: [],
                  indexes: [],
                  foreignKeys: [],
                },
              },
            },
          },
        },
      },
    },
    queryOperations: { byCodecId: new Map(), byName: new Map(), fnsFallback: new Map() },
    aggregateDescriptors: countOnlyAggregates,
    codecDescriptors: {
      descriptorFor: (codecId: string) =>
        ['pg/int4@1', 'pg/int8@1', 'pg/text@1'].includes(codecId) ? { codecId } : undefined,
      values: () => [{ codecId: 'pg/bool@1', traits: ['equality', 'boolean'] }].values(),
    },
    applyMutationDefaults: () => [],
  } as unknown as ExecutionContext<Contract>;
}

function db() {
  return sql({ context: makeStubContext(), rawCodecInferer: postgresRawCodecInferer });
}

function nestedRawSelect() {
  return db()
    .public.users.select('val', (f, fns) => {
      const inner = fns.raw`coalesce(${f.id}, 0)`.returns('pg/int4@1');
      return fns.raw`json_build_object('val', ${inner})`.returns('pg/text@1');
    })
    .buildAst();
}

describe('rawSql composition with the typed builder', () => {
  it('aliased single-column select emits a RawExpr in the projection list', () => {
    const adapter = postgresRawCodecInferer;
    const ctx = makeStubContext();
    const db = sql({ context: ctx, rawCodecInferer: adapter });

    let capturedAst: AnyExpression | undefined;
    db.public.users
      .select('greeting', (_f, fns) => {
        const expr = fns.raw`'hello'`.returns('pg/text@1');
        capturedAst = expr.buildAst();
        return expr;
      })
      .buildAst();

    expect(capturedAst).toBeInstanceOf(RawExpr);
    const raw = capturedAst as RawExpr;
    expect(raw.returns.codecId).toBe('pg/text@1');
  });

  it('aliased single-column select with field interpolation produces the correct RawExpr parts', () => {
    const ast = db()
      .public.users.select('greeting', (f, fns) =>
        fns.raw`'hello ' || ${f.name}`.returns('pg/text@1'),
      )
      .buildAst();

    const raw = ast.projection[0]?.expr as RawExpr;
    expect(raw).toBeInstanceOf(RawExpr);
    expect(raw.parts).toHaveLength(3);
    expect(raw.parts[0]).toBe("'hello ' || ");
    expect(raw.parts[1]).toBeInstanceOf(ColumnRef);
    expect((raw.parts[1] as ColumnRef).column).toBe('name');
    expect(raw.parts[2]).toBe('');
  });

  it('bulk-object select AST contains a ColumnRef entry and a RawExpr entry', () => {
    const ast = db()
      .public.users.select((f, fns) => ({
        id: f.id,
        score: fns.raw`coalesce(score, 0)`.returns('pg/int4@1'),
      }))
      .buildAst();

    expect(ast.projection.map((item) => item.expr.constructor)).toEqual([ColumnRef, RawExpr]);
  });

  it('bulk-object select via the typed builder wires the RawExpr through the AST', () => {
    const ast = db()
      .public.users.select((_f, fns) => ({ b: fns.raw`coalesce(score, 0)`.returns('pg/int4@1') }))
      .buildAst();

    expect(ast.projection[0]?.expr).toBeInstanceOf(RawExpr);
  });

  it('where with fns.gt(rawSql, literal) produces a BinaryExpr whose left operand is a RawExpr', () => {
    const ast = db()
      .public.users.select('id')
      .where((f, fns) =>
        fns.gt(
          fns.raw`extract(epoch from ${f.id})`.returns('pg/int4@1'),
          fns.raw`1700000000`.returns('pg/int4@1'),
        ),
      )
      .buildAst();

    const binary = ast.where as BinaryExpr;
    expect(binary).toBeInstanceOf(BinaryExpr);
    expect(binary.op).toBe('gt');
    const leftRaw = binary.left as RawExpr;
    expect(leftRaw).toBeInstanceOf(RawExpr);
    expect(leftRaw.parts[0]).toBe('extract(epoch from ');
    expect(leftRaw.parts[1]).toBeInstanceOf(ColumnRef);
    expect(leftRaw.parts[2]).toBe(')');
  });

  it('fns.count(rawSql) produces an AggregateExpr whose argument is a RawExpr', () => {
    const ast = db()
      .public.users.select('total', (f, fns) =>
        (fns as unknown as { count: (expr: unknown) => Expression<ScopeField> }).count(
          fns.raw`coalesce(${f.id}, 0)`.returns('pg/int4@1'),
        ),
      )
      .buildAst();

    const agg = ast.projection[0]?.expr as AggregateExpr;
    expect(agg).toBeInstanceOf(AggregateExpr);
    expect(agg.fn).toBe('count');
    const argRaw = agg.expr as RawExpr;
    expect(argRaw).toBeInstanceOf(RawExpr);
    expect(argRaw.parts[0]).toBe('coalesce(');
    expect(argRaw.parts[1]).toBeInstanceOf(ColumnRef);
    expect(argRaw.parts[2]).toBe(', 0)');
  });

  it('nested rawSql: outer parts array contains inner RawExpr as an expression element', () => {
    const outerRaw = nestedRawSelect().projection[0]?.expr as RawExpr;
    expect(outerRaw).toBeInstanceOf(RawExpr);
    expect(outerRaw.parts).toHaveLength(3);
    expect(outerRaw.parts[0]).toBe("json_build_object('val', ");
    expect(outerRaw.parts[1]).toBeInstanceOf(RawExpr);
    expect(outerRaw.parts[2]).toBe(')');

    const innerRaw = outerRaw.parts[1] as RawExpr;
    expect(innerRaw.parts).toHaveLength(3);
    expect(innerRaw.parts[0]).toBe('coalesce(');
    expect(innerRaw.parts[1]).toBeInstanceOf(ColumnRef);
    expect(innerRaw.parts[2]).toBe(', 0)');
  });

  it('nested rawSql: inner ColumnRef descends correctly through the outer RawExpr fold', () => {
    const outerRaw = nestedRawSelect().projection[0]?.expr as RawExpr;
    const columnRef = (outerRaw.parts[1] as RawExpr).parts[1] as ColumnRef;
    expect(columnRef).toBeInstanceOf(ColumnRef);
    expect(columnRef.column).toBe('id');
  });
});
