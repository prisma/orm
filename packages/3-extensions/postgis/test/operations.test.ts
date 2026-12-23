import type { CodecRef } from '@internal/framework-components/codec';
import { createSqlOperationRegistry } from '@internal/sql-operations/test';
import { ColumnRef, OperationExpr, ParamRef } from '@internal/sql-relational-core/ast';
import { describe, expect, it } from 'vitest';
import postgisDescriptor from '../src/exports/runtime';

const geometryCodec: CodecRef = { codecId: 'pg/geometry@1' };
const float8Codec: CodecRef = { codecId: 'pg/float8@1' };

function geometryExpr(value: unknown, codec: CodecRef = geometryCodec) {
  const ref = ParamRef.of(value, { codec });
  return { returnType: { codecId: codec.codecId, nullable: false }, buildAst: () => ref, codec };
}

describe('postgis operations', () => {
  it('descriptor exposes a geometry codec descriptor', () => {
    const codecs = postgisDescriptor.codecs!();
    expect(codecs).toBeDefined();
    expect(codecs.some((c) => c.codecId === 'pg/geometry@1')).toBe(true);
  });

  it('exposes the geospatial operations', () => {
    const operations = postgisDescriptor.queryOperations!();
    expect(Object.keys(operations).sort()).toEqual(
      [
        'stArea',
        'stBuffer',
        'stCentroid',
        'stContains',
        'stCoveredBy',
        'stCovers',
        'stCrosses',
        'stDisjoint',
        'stDistance',
        'stDistanceMeters',
        'stDistanceSphere',
        'stDwithin',
        'stDwithinMeters',
        'stEquals',
        'stIntersects',
        'stIntersectsBbox',
        'stLength',
        'stMakeEnvelope',
        'stMakePoint',
        'stOverlaps',
        'stPerimeter',
        'stSetSrid',
        'stTouches',
        'stTransform',
        'stWithin',
      ].sort(),
    );
  });

  it('stMakePoint and stMakeEnvelope apply to no field, so they are called through fns', () => {
    const operations = postgisDescriptor.queryOperations!();
    expect([operations['stMakePoint']?.self, operations['stMakeEnvelope']?.self]).toEqual([
      undefined,
      undefined,
    ]);
  });

  it('binary operation impls build AST with the right lowering template', () => {
    const operations = postgisDescriptor.queryOperations!();

    const cases: ReadonlyArray<readonly [string, string]> = [
      ['stDistance', '(({{self}}) <-> ({{arg0}}))'],
      ['stDistanceSphere', 'ST_DistanceSphere({{self}}, {{arg0}})'],
      ['stContains', 'ST_Contains({{self}}, {{arg0}})'],
      ['stWithin', 'ST_Within({{self}}, {{arg0}})'],
      ['stIntersects', 'ST_Intersects({{self}}, {{arg0}})'],
      ['stIntersectsBbox', '(({{self}}) && ({{arg0}}))'],
    ];

    for (const [method, template] of cases) {
      const op = operations[method];
      expect(op, method).toBeDefined();
      const expr = op?.impl(
        geometryExpr({ type: 'Point', coordinates: [0, 0] }) as never,
        { type: 'Point', coordinates: [1, 1] } as never,
      ) as unknown as { buildAst(): OperationExpr };
      const ast = expr.buildAst();
      expect(ast).toBeInstanceOf(OperationExpr);
      expect(ast.lowering).toEqual({
        targetFamily: 'sql',
        template,
      });
    }
  });

  it('stDwithin impl has three-argument template', () => {
    const op = postgisDescriptor.queryOperations!()['stDwithin'];
    expect(op).toBeDefined();
    const expr = op?.impl(
      geometryExpr({ type: 'Point', coordinates: [0, 0] }) as never,
      { type: 'Point', coordinates: [1, 1] } as never,
      geometryExpr(1000, float8Codec) as never,
    ) as unknown as { buildAst(): OperationExpr };
    const ast = expr.buildAst();
    expect(ast.lowering).toEqual({
      targetFamily: 'sql',
      template: 'ST_DWithin({{self}}, {{arg0}}, {{arg1}})',
    });
  });

  it('binary impls thread the column codec from self onto the user-value ParamRef', () => {
    const operations = postgisDescriptor.queryOperations!();
    const columnSelf = {
      codec: geometryCodec,
      returnType: { codecId: 'pg/geometry@1', nullable: false, codec: geometryCodec },
      buildAst: () => ColumnRef.of('cafe', 'location'),
    };
    const binaryMethods = [
      'stDistance',
      'stDistanceSphere',
      'stContains',
      'stWithin',
      'stIntersects',
      'stIntersectsBbox',
    ] as const;
    for (const method of binaryMethods) {
      const op = operations[method];
      expect(op, method).toBeDefined();
      const expr = op?.impl(
        columnSelf as never,
        { type: 'Point', coordinates: [1, 1] } as never,
      ) as unknown as { buildAst(): OperationExpr };
      const ast = expr.buildAst();
      const otherArg = ast.args?.[0];
      expect(otherArg, `${method} arg0`).toBeInstanceOf(ParamRef);
      expect((otherArg as ParamRef).codec, `${method} codec`).toEqual(geometryCodec);
    }
  });

  it('stDwithin threads the column codec onto its geometry arg', () => {
    const op = postgisDescriptor.queryOperations!()['stDwithin'];
    expect(op).toBeDefined();
    const columnSelf = {
      codec: geometryCodec,
      returnType: { codecId: 'pg/geometry@1', nullable: false, codec: geometryCodec },
      buildAst: () => ColumnRef.of('cafe', 'location'),
    };
    const expr = op?.impl(
      columnSelf as never,
      { type: 'Point', coordinates: [1, 1] } as never,
      1000 as never,
    ) as unknown as { buildAst(): OperationExpr };
    const ast = expr.buildAst();
    const otherArg = ast.args?.[0];
    expect(otherArg).toBeInstanceOf(ParamRef);
    expect((otherArg as ParamRef).codec).toEqual(geometryCodec);
  });

  it('operations register into a SqlOperationRegistry', () => {
    const operations = postgisDescriptor.queryOperations!();
    const registry = createSqlOperationRegistry();
    for (const [method, entry] of Object.entries(operations)) {
      registry.register(method, entry, 'postgis');
    }

    const forGeometry = registry.settle([], 'postgres').byCodecId.get('pg/geometry@1');
    expect(forGeometry?.get('stDistance')).toBeDefined();
    expect(forGeometry?.get('stDwithin')).toBeDefined();
    expect(forGeometry?.get('stIntersectsBbox')).toBeDefined();
  });

  it('a result is nullable when an argument is, and a distance always is', () => {
    const operations = postgisDescriptor.queryOperations!();
    const point = { type: 'Point', coordinates: [0, 0] };
    const nullable = {
      ...geometryExpr(point),
      returnType: { codecId: 'pg/geometry@1', nullable: true },
    };
    const resultNullable = (name: string, ...args: unknown[]) =>
      Reflect.apply(operations[name]!.impl, undefined, args).returnType.nullable;

    expect({
      required: resultNullable('stContains', geometryExpr(point), point),
      nullableReceiver: resultNullable('stContains', nullable, point),
      nullArgument: resultNullable('stContains', geometryExpr(point), null),
      pointWithoutSrid: resultNullable('stMakePoint', 1, 2),
      distances: ['stDistance', 'stDistanceSphere', 'stDistanceMeters'].map((name) =>
        resultNullable(name, geometryExpr(point), point),
      ),
    }).toEqual({
      required: false,
      nullableReceiver: true,
      nullArgument: true,
      pointWithoutSrid: false,
      distances: [true, true, true],
    });
  });
});
