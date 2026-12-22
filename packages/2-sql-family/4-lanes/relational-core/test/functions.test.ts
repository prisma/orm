import { readFileSync } from 'node:fs';
import type { SqlOperationDescriptors, SqlQueryOperations } from '@internal/sql-operations';
import { createSqlOperationRegistry } from '@internal/sql-operations/test';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  AndExpr,
  BinaryExpr,
  ColumnRef,
  ExistsExpr,
  IdentifierRef,
  ListExpression,
  LiteralExpr,
  NullCheckExpr,
  OperationExpr,
  OrExpr,
  ParamRef,
  PreparedParamRef,
  SelectAst,
  SubqueryExpr,
  TableSource,
} from '../src/ast/types';
import type { ScopeField } from '../src/expression';
import { ExpressionImpl } from '../src/expression-impl';
import { type BuiltinFunctions, createFunctions, type Functions } from '../src/functions';

const int4 = {
  codecId: 'pg/int4@1',
  nullable: false,
  codec: { codecId: 'pg/int4@1' },
} satisfies ScopeField;
const text = {
  codecId: 'pg/text@1',
  nullable: false,
  codec: { codecId: 'pg/text@1' },
} satisfies ScopeField;

const topLevel = <T extends ScopeField>(name: string, field: T) =>
  new ExpressionImpl(IdentifierRef.of(name), field);
const column = <T extends ScopeField>(table: string, name: string, field: T) =>
  new ExpressionImpl(ColumnRef.of(table, name), field);

const f = () => ({
  id: topLevel('id', int4),
  name: topLevel('name', text),
  email: topLevel('email', text),
});
const jf = () => ({
  name: topLevel('name', text),
  title: topLevel('title', text),
  users: { id: column('users', 'id', int4), name: column('users', 'name', text) },
  posts: {
    id: column('posts', 'id', int4),
    title: column('posts', 'title', text),
    user_id: column('posts', 'user_id', int4),
  },
});

function makeSubquery(idNullable = false) {
  const ast = SelectAst.from(TableSource.named('posts')).addProjection(
    'id',
    ColumnRef.of('posts', 'id'),
  );
  return { buildAst: () => ast, getRowFields: () => ({ id: { ...int4, nullable: idNullable } }) };
}

const stubInferer = { inferCodec: () => 'pg/text@1' };
const booleanCodecId = 'test/boolean@1';

type BooleanCodecQC = {
  readonly codecTypes: {
    readonly 'test/boolean@1': { input: boolean; output: boolean; traits: 'equality' | 'boolean' };
  };
  readonly queryOperationTypes: Record<string, never>;
};

function settled(
  byPackage: Readonly<Record<string, SqlOperationDescriptors>>,
  codecs: readonly { readonly codecId: string; readonly traits: readonly string[] }[] = [],
): SqlQueryOperations {
  const registry = createSqlOperationRegistry();
  for (const [packageId, operations] of Object.entries(byPackage)) {
    for (const [name, operation] of Object.entries(operations)) {
      registry.register(name, operation, packageId);
    }
  }
  return registry.settle(codecs, 'postgres');
}

const noOperations = settled({});
const booleanFns = createFunctions<BooleanCodecQC>(noOperations, stubInferer, booleanCodecId);

describe('createFunctions', () => {
  let fns: ReturnType<typeof createFunctions>;

  beforeEach(() => {
    fns = createFunctions(noOperations, stubInferer, booleanCodecId);
  });

  describe('comparison operators', () => {
    it('eq produces BinaryExpr with op eq', () => {
      const result = fns.eq(f().id, 1);
      const ast = result.buildAst() as BinaryExpr;

      expect(ast).toBeInstanceOf(BinaryExpr);
      expect(ast.op).toBe('eq');
      expect(ast.left).toBeInstanceOf(IdentifierRef);
      expect((ast.left as IdentifierRef).name).toBe('id');
      expect(ast.right).toBeInstanceOf(ParamRef);
      expect((ast.right as ParamRef).value).toBe(1);
    });

    it('ne produces BinaryExpr with op neq', () => {
      const result = fns.ne(f().id, 1);
      expect((result.buildAst() as BinaryExpr).op).toBe('neq');
    });

    it('gt produces BinaryExpr with op gt', () => {
      const result = fns.gt(f().id, 5);
      expect((result.buildAst() as BinaryExpr).op).toBe('gt');
    });

    it('gte produces BinaryExpr with op gte', () => {
      const result = fns.gte(f().id, 5);
      expect((result.buildAst() as BinaryExpr).op).toBe('gte');
    });

    it('lt produces BinaryExpr with op lt', () => {
      const result = fns.lt(f().id, 5);
      expect((result.buildAst() as BinaryExpr).op).toBe('lt');
    });

    it('lte produces BinaryExpr with op lte', () => {
      const result = fns.lte(f().id, 5);
      expect((result.buildAst() as BinaryExpr).op).toBe('lte');
    });

    it('eq with two expressions produces BinaryExpr with both ColumnRefs', () => {
      const fields = jf();
      const result = fns.eq(fields.users.id, fields.posts.user_id);
      const ast = result.buildAst() as BinaryExpr;

      expect(ast.op).toBe('eq');
      expect(ast.left).toBeInstanceOf(ColumnRef);
      expect(ast.right).toBeInstanceOf(ColumnRef);
      expect((ast.left as ColumnRef).table).toBe('users');
      expect((ast.right as ColumnRef).table).toBe('posts');
    });

    it('eq with null produces NullCheckExpr (IS NULL)', () => {
      const result = fns.eq(f().id, null);
      const ast = result.buildAst() as NullCheckExpr;

      expect(ast).toBeInstanceOf(NullCheckExpr);
      expect(ast.isNull).toBe(true);
      expect(ast.expr).toBeInstanceOf(IdentifierRef);
    });

    it('ne with null produces NullCheckExpr (IS NOT NULL)', () => {
      const result = fns.ne(f().name, null);
      const ast = result.buildAst() as NullCheckExpr;

      expect(ast).toBeInstanceOf(NullCheckExpr);
      expect(ast.isNull).toBe(false);
      expect(ast.expr).toBeInstanceOf(IdentifierRef);
    });

    it('eq with null on left side produces NullCheckExpr', () => {
      const result = fns.eq(null, f().id);
      const ast = result.buildAst() as NullCheckExpr;

      expect(ast).toBeInstanceOf(NullCheckExpr);
      expect(ast.isNull).toBe(true);
      expect(ast.expr).toBeInstanceOf(IdentifierRef);
    });

    it('ne with null on left side produces NullCheckExpr (IS NOT NULL)', () => {
      const ast = fns.ne(null, f().id).buildAst();

      expect(ast).toEqual(NullCheckExpr.isNotNull(IdentifierRef.of('id')));
    });
  });

  describe('logical operators', () => {
    it('and inlines a boolean value as a literal', () => {
      const ast = booleanFns.and(true, fns.eq(f().id, 1)).buildAst() as AndExpr;

      expect(ast.exprs[0]).toEqual(new LiteralExpr(true));
    });

    it('and produces AndExpr', () => {
      const fields = f();
      const eq1 = fns.eq(fields.id, 1);
      const eq2 = fns.eq(fields.name, 'alice');
      const result = fns.and(eq1, eq2);
      const ast = result.buildAst() as AndExpr;

      expect(ast).toBeInstanceOf(AndExpr);
      expect(ast.exprs).toHaveLength(2);
      expect(ast.exprs[0]).toBeInstanceOf(BinaryExpr);
      expect(ast.exprs[1]).toBeInstanceOf(BinaryExpr);
    });

    it('or produces OrExpr', () => {
      const fields = f();
      const eq1 = fns.eq(fields.id, 1);
      const eq2 = fns.eq(fields.id, 2);
      const result = fns.or(eq1, eq2);
      const ast = result.buildAst() as OrExpr;

      expect(ast).toBeInstanceOf(OrExpr);
      expect(ast.exprs).toHaveLength(2);
    });
  });

  describe('subquery predicates', () => {
    it('exists produces ExistsExpr', () => {
      const result = fns.exists(makeSubquery() as never);
      const ast = result.buildAst() as ExistsExpr;

      expect(ast).toBeInstanceOf(ExistsExpr);
      expect(ast.notExists).toBe(false);
      expect(ast.subquery).toBeInstanceOf(SelectAst);
    });

    it('notExists produces ExistsExpr with notExists=true', () => {
      const result = fns.notExists(makeSubquery() as never);
      const ast = result.buildAst() as ExistsExpr;

      expect(ast).toBeInstanceOf(ExistsExpr);
      expect(ast.notExists).toBe(true);
    });
  });

  describe('codec propagation', () => {
    it('eq(field, value) propagates codec from the column-bound left side onto the ParamRef', () => {
      const result = fns.eq(f().email, 'alice@example.com');
      const ast = result.buildAst() as BinaryExpr;
      const right = ast.right as ParamRef;

      expect(right).toBeInstanceOf(ParamRef);
      expect(right.codec).toBeDefined();
      expect(right.codec?.codecId).toBe('pg/text@1');
    });

    it('eq(value, field) propagates codec from the column-bound right side onto the ParamRef', () => {
      const result = fns.eq('alice@example.com', f().email);
      const ast = result.buildAst() as BinaryExpr;
      const left = ast.left as ParamRef;

      expect(left).toBeInstanceOf(ParamRef);
      expect(left.codec).toBeDefined();
      expect(left.codec?.codecId).toBe('pg/text@1');
    });

    it('comparison operators propagate codec onto value-side ParamRefs', () => {
      const result = fns.gt(f().id, 5);
      const ast = result.buildAst() as BinaryExpr;
      const right = ast.right as ParamRef;

      expect(right.codec).toBeDefined();
      expect(right.codec?.codecId).toBe('pg/int4@1');
    });

    it('in() propagates codec onto every value ParamRef in the list', () => {
      const result = fns.in(f().email, ['a@x', 'b@x', 'c@x']);
      const ast = result.buildAst() as BinaryExpr;
      const list = ast.right as ListExpression;

      for (const value of list.values) {
        expect(value).toBeInstanceOf(ParamRef);
        expect((value as ParamRef).codec).toBeDefined();
        expect((value as ParamRef).codec?.codecId).toBe('pg/text@1');
      }
    });
  });

  describe('in / notIn', () => {
    it('in with array produces BinaryExpr with ListExpression of ParamRefs', () => {
      const result = fns.in(f().id, [1, 2, 3]);
      const ast = result.buildAst() as BinaryExpr;

      expect(ast).toBeInstanceOf(BinaryExpr);
      expect(ast.op).toBe('in');
      expect(ast.left).toBeInstanceOf(IdentifierRef);
      expect(ast.right).toBeInstanceOf(ListExpression);
      const list = ast.right as ListExpression;
      expect(list.values).toHaveLength(3);
      expect(list.values.every((v) => v instanceof ParamRef)).toBe(true);
    });

    it('in with subquery produces BinaryExpr with SubqueryExpr', () => {
      const result = fns.in(f().id, makeSubquery() as never);
      const ast = result.buildAst() as BinaryExpr;

      expect(ast.op).toBe('in');
      expect(ast.right).toBeInstanceOf(SubqueryExpr);
    });

    it('notIn with array produces BinaryExpr with op notIn', () => {
      const result = fns.notIn(f().id, [1, 2]);
      const ast = result.buildAst() as BinaryExpr;

      expect(ast.op).toBe('notIn');
      expect(ast.right).toBeInstanceOf(ListExpression);
    });

    it('notIn with subquery produces BinaryExpr with SubqueryExpr', () => {
      const result = fns.notIn(f().id, makeSubquery() as never);
      const ast = result.buildAst() as BinaryExpr;

      expect(ast.op).toBe('notIn');
      expect(ast.right).toBeInstanceOf(SubqueryExpr);
    });

    describe('with a list expression', () => {
      const id = new ExpressionImpl(IdentifierRef.of('id'), {
        codecId: 'pg/int4@1',
        nullable: false,
      } as const);
      const ids = PreparedParamRef.of('ids', { codecId: 'pg/int4@1', many: true });
      const listParam = () =>
        new ExpressionImpl(ids, {
          codecId: 'pg/int4@1',
          nullable: false,
          many: true,
          elementNullable: false,
        } as const);

      it('in takes the list expression as its right operand', () => {
        expect(fns.in(id, listParam()).buildAst()).toEqual(
          BinaryExpr.in(IdentifierRef.of('id'), ids),
        );
      });

      it('notIn takes the list expression as its right operand', () => {
        expect(fns.notIn(id, listParam()).buildAst()).toEqual(
          BinaryExpr.notIn(IdentifierRef.of('id'), ids),
        );
      });

      it.each(['in', 'notIn'] as const)(
        '%s refuses an expression of one value with ORM.ARGUMENT_INVALID',
        (op) => {
          const one = new ExpressionImpl(IdentifierRef.of('other'), {
            codecId: 'pg/int4@1',
            nullable: false,
          } as const);
          expect(() => fns[op](id, one as never)).toThrow(
            expect.objectContaining({ code: 'ORM.ARGUMENT_INVALID', meta: { op } }),
          );
        },
      );

      it('in takes a list column as its right operand', () => {
        const name = new ExpressionImpl(IdentifierRef.of('name'), {
          codecId: 'pg/text@1',
          nullable: false,
        } as const);
        const tags = new ExpressionImpl(ColumnRef.of('posts', 'tags'), {
          codecId: 'pg/text@1',
          nullable: false,
          many: true,
        } as const);
        expect(fns.in(name, tags).buildAst()).toEqual(
          BinaryExpr.in(IdentifierRef.of('name'), ColumnRef.of('posts', 'tags')),
        );
      });
    });
  });
});

describe('a name that is neither a built-in function nor a registered operation', () => {
  it('reads as undefined', () => {
    expect(
      Reflect.get(createFunctions(noOperations, stubInferer, booleanCodecId), 'unknownFunction'),
    ).toBeUndefined();
  });
});

describe('extension functions', () => {
  it('produces OperationExpr from queryOperationTypes', () => {
    const vectorField: ScopeField = { codecId: 'pgvector/vector@1', nullable: false };
    const lowering = {
      targetFamily: 'sql' as const,
      template: '{{self}} <=> {{arg0}}',
    };
    const resultField: ScopeField = { codecId: 'pg/float8@1', nullable: false };

    const cosineDistanceImpl = (a: unknown, b: unknown) => {
      const selfAst = (a as ExpressionImpl).buildAst();
      const otherAst = (b as ExpressionImpl).buildAst();
      return new ExpressionImpl(
        new OperationExpr({
          method: 'cosineDistance',
          self: selfAst,
          args: [otherAst],
          returns: resultField,
          lowering,
        }),
        resultField,
      );
    };

    const operations = {
      cosineDistance: {
        self: { codecId: 'pgvector/vector@1' } as const,
        impl: cosineDistanceImpl,
      },
    };

    const fns = createFunctions(settled({ pgvector: operations }), stubInferer, booleanCodecId);

    const expr1 = new ExpressionImpl(ColumnRef.of('posts', 'embedding'), vectorField);
    const expr2 = new ExpressionImpl(ColumnRef.of('other', 'embedding'), vectorField);

    type TestQC = {
      readonly codecTypes: Record<string, { readonly input: unknown; readonly output: unknown }>;
      readonly capabilities: readonly string[];
      readonly queryOperationTypes: typeof operations;
      readonly resolvedColumnOutputTypes: Record<string, never>;
      readonly aggregateTypes: Record<string, never>;
    };
    const typedFns = fns as unknown as Functions<TestQC>;
    const result = (typedFns.cosineDistance as typeof cosineDistanceImpl)(expr1, expr2);

    expect(result).toBeInstanceOf(ExpressionImpl);
    const ast = (result as ExpressionImpl).buildAst() as OperationExpr;
    expect(ast).toBeInstanceOf(OperationExpr);
    expect(ast.method).toBe('cosineDistance');
    expect(ast.self).toBeInstanceOf(ColumnRef);
    expect((ast.self as ColumnRef).table).toBe('posts');
    expect(ast.args).toHaveLength(1);
    expect(ast.args[0]).toBeInstanceOf(ColumnRef);
    expect((result as ExpressionImpl).returnType).toEqual({
      codecId: 'pg/float8@1',
      nullable: false,
    });
  });
});

describe('parameter embedding', () => {
  it('inline literal values are embedded as ParamRef nodes', () => {
    const fns = createFunctions(noOperations, stubInferer, booleanCodecId);
    const fields = f();

    const r1 = fns.eq(fields.id, 42);
    const r2 = fns.eq(fields.name, 'alice');

    const ast1 = r1.buildAst() as BinaryExpr;
    const ast2 = r2.buildAst() as BinaryExpr;
    expect((ast1.right as ParamRef).value).toBe(42);
    expect((ast2.right as ParamRef).value).toBe('alice');
  });

  it('expression-to-expression comparisons do not create ParamRefs', () => {
    const fns = createFunctions(noOperations, stubInferer, booleanCodecId);
    const fields = jf();

    const result = fns.eq(fields.users.id, fields.posts.user_id);
    const ast = result.buildAst() as BinaryExpr;
    expect(ast.left).toBeInstanceOf(ColumnRef);
    expect(ast.right).toBeInstanceOf(ColumnRef);
  });
});

describe('one operation name from two packages', () => {
  const float8: ScopeField = { codecId: 'pg/float8@1', nullable: false };
  const vector: ScopeField = { codecId: 'pg/vector@1', nullable: false };
  const textList: ScopeField = { codecId: 'pg/text@1', nullable: false, many: true };

  const distanceBy = (template: string) => (self: unknown, other: unknown) =>
    new ExpressionImpl(
      new OperationExpr({
        method: 'distance',
        self: (self as ExpressionImpl).buildAst(),
        args: [(other as ExpressionImpl).buildAst()],
        returns: float8,
        lowering: { targetFamily: 'sql', template },
      }),
      float8,
    );

  const fns = createFunctions(
    settled({
      postgres: {
        distance: {
          self: { codecId: 'pg/float8@1' },
          impl: distanceBy('abs({{self}} - {{arg0}})'),
        },
        size: { self: { many: true }, impl: distanceBy('cardinality({{self}})') },
      },
      acme: {
        distance: { self: { codecId: 'pg/vector@1' }, impl: distanceBy('{{self}} <-> {{arg0}}') },
        size: { self: { codecId: 'pg/vector@1' }, impl: distanceBy('vector_dims({{self}})') },
      },
    }),
    stubInferer,
    booleanCodecId,
  );
  const call = (name: string, ...args: unknown[]) =>
    (Reflect.get(fns, name) as (...args: unknown[]) => ExpressionImpl)(...args).buildAst();

  it('calls the operation for the codec of the first argument', () => {
    expect([
      call('distance', column('t', 'a', float8), column('t', 'b', float8)),
      call('distance', column('t', 'v', vector), column('t', 'w', vector)),
    ]).toEqual([
      new OperationExpr({
        method: 'distance',
        self: ColumnRef.of('t', 'a'),
        args: [ColumnRef.of('t', 'b')],
        returns: float8,
        lowering: { targetFamily: 'sql', template: 'abs({{self}} - {{arg0}})' },
      }),
      new OperationExpr({
        method: 'distance',
        self: ColumnRef.of('t', 'v'),
        args: [ColumnRef.of('t', 'w')],
        returns: float8,
        lowering: { targetFamily: 'sql', template: '{{self}} <-> {{arg0}}' },
      }),
    ]);
  });

  it('calls the operation for list fields when the first argument is a list', () => {
    expect(call('size', column('t', 'tags', textList), column('t', 'tags', textList))).toEqual(
      new OperationExpr({
        method: 'distance',
        self: ColumnRef.of('t', 'tags'),
        args: [ColumnRef.of('t', 'tags')],
        returns: float8,
        lowering: { targetFamily: 'sql', template: 'cardinality({{self}})' },
      }),
    );
  });

  it('calls the extension operation when the first argument chooses none by codec', () => {
    expect(call('distance', column('t', 'n', int4), column('t', 'w', vector))).toEqual(
      new OperationExpr({
        method: 'distance',
        self: ColumnRef.of('t', 'n'),
        args: [ColumnRef.of('t', 'w')],
        returns: float8,
        lowering: { targetFamily: 'sql', template: '{{self}} <-> {{arg0}}' },
      }),
    );
  });
});

describe('an extension operation called with a value first, after the target adds its name', () => {
  const marker = (by: string) => (first: unknown) => ({
    returnType: { codecId: 'pg/float8@1', nullable: false },
    by,
    first,
  });
  const extensionOnly = createFunctions(
    settled({ acme: { similarity: { self: { codecId: 'acme/vec@1' }, impl: marker('acme') } } }),
    stubInferer,
    booleanCodecId,
  );
  const afterTheTargetAddsIt = createFunctions(
    settled({
      postgres: { similarity: { self: { codecId: 'pg/float8@1' }, impl: marker('postgres') } },
      acme: { similarity: { self: { codecId: 'acme/vec@1' }, impl: marker('acme') } },
    }),
    stubInferer,
    booleanCodecId,
  );
  const similarity = (fns: object) =>
    Reflect.get(fns, 'similarity') as (...args: unknown[]) => { by: string };

  it('keeps calling the extension operation', () => {
    expect([
      similarity(extensionOnly)([1, 2, 3]),
      similarity(afterTheTargetAddsIt)([1, 2, 3]),
    ]).toEqual([
      { returnType: { codecId: 'pg/float8@1', nullable: false }, by: 'acme', first: [1, 2, 3] },
      { returnType: { codecId: 'pg/float8@1', nullable: false }, by: 'acme', first: [1, 2, 3] },
    ]);
  });

  it('calls the target operation for a column of its codec', () => {
    const float8: ScopeField = { codecId: 'pg/float8@1', nullable: false };
    expect(similarity(afterTheTargetAddsIt)(column('t', 'a', float8)).by).toBe('postgres');
  });

  it.each(['pgvector', 'postgis'])(
    'keeps calling the extension operation after %s adds its name',
    (packId) => {
      const afterOurExtensionAddsIt = createFunctions(
        settled({
          [packId]: { similarity: { self: { codecId: 'pg/vector@1' }, impl: marker(packId) } },
          acme: { similarity: { self: { codecId: 'acme/vec@1' }, impl: marker('acme') } },
        }),
        stubInferer,
        booleanCodecId,
      );

      expect(similarity(afterOurExtensionAddsIt)([1, 2, 3]).by).toBe('acme');
    },
  );

  it("is refused when an extension's operation has a name pgvector has in 8.0", () => {
    const beside8Name = createFunctions(
      settled({
        pgvector: {
          cosineDistance: { self: { codecId: 'pg/vector@1' }, impl: marker('pgvector') },
        },
        acme: { cosineDistance: { self: { codecId: 'acme/vec@1' }, impl: marker('acme') } },
      }),
      stubInferer,
      booleanCodecId,
    );

    expect(() =>
      (Reflect.get(beside8Name, 'cosineDistance') as (...args: unknown[]) => unknown)([1, 2, 3]),
    ).toThrow(expect.objectContaining({ code: 'RUNTIME.ARGUMENT_INVALID' }));
  });

  it('is refused when two extensions provide the name, naming what each applies to', () => {
    const twoExtensions = createFunctions(
      settled({
        acme: { similarity: { self: { codecId: 'acme/vec@1' }, impl: marker('acme') } },
        other: { similarity: { self: { many: true }, impl: marker('other') } },
      }),
      stubInferer,
      booleanCodecId,
    );

    expect(() => similarity(twoExtensions)(3)).toThrow(
      expect.objectContaining({
        code: 'RUNTIME.ARGUMENT_INVALID',
        message:
          'fns.similarity received a first argument of a number, which has no codec. Several packages provide an operation named "similarity", and fns.similarity chooses one by the codec of its first argument: they apply to codec "acme/vec@1" or list fields. Pass a column or an expression of one of those as the first argument.',
        meta: {
          helper: 'similarity',
          argument: 'first',
          received: 'a number, which has no codec',
          appliesTo: ['codec "acme/vec@1"', 'list fields'],
        },
      }),
    );
    expect(() => similarity(twoExtensions)([1, 2])).toThrow(
      expect.objectContaining({
        message: expect.stringContaining('first argument of an array, which has no codec.'),
      }),
    );
    expect(() => similarity(twoExtensions)(undefined)).toThrow(
      expect.objectContaining({
        message: expect.stringContaining('first argument of undefined, which has no codec.'),
      }),
    );
    expect(() => similarity(twoExtensions)(column('t', 'n', int4))).toThrow(
      expect.objectContaining({
        message: expect.stringContaining('first argument of codec "pg/int4@1".'),
      }),
    );
  });
});

describe('the refusal of a first argument that chooses no operation', () => {
  const marker = () => ({ returnType: { codecId: 'pg/float8@1', nullable: false } });
  const twoCodecs = createFunctions(
    settled({
      acme: { similarity: { self: { codecId: 'acme/vec@1' }, impl: marker } },
      other: { similarity: { self: { codecId: 'other/vec@1' }, impl: marker } },
    }),
    stubInferer,
    booleanCodecId,
  );
  const similarity = Reflect.get(twoCodecs, 'similarity') as (...args: unknown[]) => unknown;
  const textList: ScopeField = { codecId: 'pg/text@1', nullable: false, many: true };

  it('describes an object and a list column, and lists only the codecs', () => {
    expect(() => similarity({})).toThrow(
      expect.objectContaining({
        message:
          'fns.similarity received a first argument of an object, which has no codec. Several packages provide an operation named "similarity", and fns.similarity chooses one by the codec of its first argument: they apply to codec "acme/vec@1" or codec "other/vec@1". Pass a column or an expression of one of those as the first argument.',
      }),
    );
    expect(() => similarity(column('t', 'tags', textList))).toThrow(
      expect.objectContaining({
        meta: {
          helper: 'similarity',
          argument: 'first',
          received: 'a list of codec "pg/text@1"',
          appliesTo: ['codec "acme/vec@1"', 'codec "other/vec@1"'],
        },
      }),
    );
  });

  it('is refused when no extension provides the name', () => {
    const fns = createFunctions(
      {
        byCodecId: new Map([
          ['pg/int4@1', new Map([['near', { impl: marker }]])],
          ['pg/text@1', new Map([['near', { impl: marker }]])],
        ]),
        byName: new Map([['near', [{ impl: marker }, { impl: marker }]]]),
        fnsFallback: new Map(),
      },
      stubInferer,
      booleanCodecId,
    );

    expect(() => (Reflect.get(fns, 'near') as (first: unknown) => unknown)(3)).toThrow(
      expect.objectContaining({ code: 'RUNTIME.ARGUMENT_INVALID' }),
    );
  });
});

describe('an operation named like a built-in function added after 8.0', () => {
  it('wins over the built-in function', () => {
    const impl = () => new ExpressionImpl(LiteralExpr.of(1), int4);
    const fns = createFunctions(
      {
        byCodecId: new Map(),
        byName: new Map([['exists', [{ impl }]]]),
        fnsFallback: new Map([['exists', [{ impl }]]]),
      },
      stubInferer,
      booleanCodecId,
    );

    expect(Reflect.get(fns, 'exists')).toBe(impl);
  });
});

/** Built-in functions added after 8.0.0, which stay off `builtinNames` in the SQL operations package (ADR 342). */
const builtinFunctionsAddedAfter80: readonly string[] = [];

const builtinFunctionNames = {
  eq: true,
  ne: true,
  gt: true,
  gte: true,
  lt: true,
  lte: true,
  and: true,
  or: true,
  exists: true,
  notExists: true,
  in: true,
  notIn: true,
  raw: true,
} as const satisfies Record<
  keyof BuiltinFunctions<Record<string, { readonly input: unknown }>>,
  true
>;

const { version: rootVersion } = JSON.parse(
  readFileSync(new URL('../../../../../package.json', import.meta.url), 'utf8'),
) as { version: string };

const int4Expression = () => new ExpressionImpl(LiteralExpr.of(1), int4);

describe('the names a query operation may not take', () => {
  it('include every built-in function', () => {
    const fns = createFunctions(noOperations, stubInferer, booleanCodecId);
    const names = Object.keys(builtinFunctionNames);

    expect(names.filter((name) => Reflect.get(fns, name) === undefined)).toEqual([]);
    const refusedFromTheTarget = (name: string) => {
      try {
        createSqlOperationRegistry().register(name, { impl: () => int4Expression() }, 'postgres');
        return false;
      } catch {
        return true;
      }
    };
    expect(
      names.filter(
        (name) => !refusedFromTheTarget(name) && !builtinFunctionsAddedAfter80.includes(name),
      ),
      rootVersion.startsWith('8.0.0-')
        ? 'Until 8.0.0 is released, add each new built-in function to builtinNames in packages/2-sql-family/1-core/operations/src/index.ts.'
        : 'A built-in function added after 8.0.0 must not go on builtinNames in packages/2-sql-family/1-core/operations/src/index.ts: that would refuse every extension that already has an operation with its name, which then wins over the built-in (ADR 342). Add it to builtinFunctionsAddedAfter80 here instead.',
    ).toEqual([]);
    expect(builtinFunctionsAddedAfter80.filter(refusedFromTheTarget)).toEqual([]);
  });
});

describe('the returnType of a condition', () => {
  const fns = createFunctions(noOperations, stubInferer, booleanCodecId);
  const id = topLevel('id', int4);
  const maybeId = topLevel('maybe_id', { ...int4, nullable: true });
  const ids = makeSubquery(false) as never;
  const maybeIds = makeSubquery(true) as never;
  const list = (nullable: boolean, elementNullable: boolean) =>
    new ExpressionImpl(PreparedParamRef.of('ids', { codecId: 'pg/int4@1', many: true }), {
      codecId: 'pg/int4@1',
      nullable,
      many: true,
      elementNullable,
    } as const);
  const intList = list(false, false);
  const maybeIntList = list(true, false);
  const listOfMaybeInts = list(false, true);
  const listOfUnknown = topLevel('ints', { ...int4, nullable: false, many: true } as const);

  it.each([
    ['eq(id, null)', () => fns.eq(id, null), false],
    ['eq(maybeId, null)', () => fns.eq(maybeId, null), false],
    ['ne(null, maybeId)', () => fns.ne(null, maybeId), false],
    ['eq(id, 1)', () => fns.eq(id, 1), false],
    ['eq(maybeId, 1)', () => fns.eq(maybeId, 1), true],
    ['ne(id, maybeId)', () => fns.ne(id, maybeId), true],
    ['gt(id, 1)', () => fns.gt(id, 1), false],
    ['lte(maybeId, 1)', () => fns.lte(maybeId, 1), true],
    ['gte(id, null)', () => fns.gte(id, null), true],
    ['in(id, [1, 2])', () => fns.in(id, [1, 2]), false],
    ['in(maybeId, [1])', () => fns.in(maybeId, [1]), true],
    ['in(id, [1, null])', () => fns.in(id, [1, null]), true],
    ['notIn(id, [maybeId])', () => fns.notIn(id, [maybeId]), true],
    ['in(id, ids)', () => fns.in(id, ids), false],
    ['in(maybeId, ids)', () => fns.in(maybeId, ids), true],
    ['notIn(id, maybeIds)', () => fns.notIn(id, maybeIds), true],
    ['in(id, intList)', () => fns.in(id, intList), false],
    ['in(maybeId, intList)', () => fns.in(maybeId, intList), true],
    ['notIn(id, maybeIntList)', () => fns.notIn(id, maybeIntList), true],
    ['in(id, listOfMaybeInts)', () => fns.in(id, listOfMaybeInts), true],
    ['notIn(id, listOfMaybeInts)', () => fns.notIn(id, listOfMaybeInts), true],
    ['in(id, listOfUnknown)', () => fns.in(id, listOfUnknown), true],
    ['eq(intList, intList)', () => fns.eq(intList, intList), false],
    ['ne(intList, maybeIntList)', () => fns.ne(intList, maybeIntList), true],
    ['eq(intList, [1, null])', () => fns.eq(intList, [1, null]), false],
    ['eq(maybeIntList, [1])', () => fns.eq(maybeIntList, [1]), true],
    ['eq(maybeIntList, null)', () => fns.eq(maybeIntList, null), false],
    ['exists(maybeIds)', () => fns.exists(maybeIds), false],
    ['notExists(maybeIds)', () => fns.notExists(maybeIds), false],
    ['and(gt(id, 1), true)', () => booleanFns.and(fns.gt(id, 1), true), false],
    ['or(gt(id, 1), eq(maybeId, 1))', () => fns.or(fns.gt(id, 1), fns.eq(maybeId, 1)), true],
    ['and(gt(id, 1), null)', () => fns.and(fns.gt(id, 1), null), true],
    ['or()', () => fns.or(), false],
  ])('%s has the boolean codec and nullable %s', (_call, build, nullable) => {
    expect(build().returnType).toEqual({ codecId: booleanCodecId, nullable });
  });
});
