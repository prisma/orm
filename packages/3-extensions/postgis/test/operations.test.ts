import type { CodecRef } from '@internal/framework-components/codec';
import { createSqlOperationRegistry } from '@internal/sql-operations';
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

  it('exposes the seven geospatial operations', () => {
    const operations = postgisDescriptor.queryOperations!();
    expect(Object.keys(operations).sort()).toEqual(
      [
        'contains',
        'distance',
        'distanceSphere',
        'dwithin',
        'intersects',
        'intersectsBbox',
        'within',
      ].sort(),
    );
  });

  it('binary operation impls build AST with the right lowering template', () => {
    const operations = postgisDescriptor.queryOperations!();

    const cases: ReadonlyArray<readonly [string, string]> = [
      ['distance', 'ST_Distance({{self}}, {{arg0}})'],
      ['distanceSphere', 'ST_DistanceSphere({{self}}, {{arg0}})'],
      ['contains', 'ST_Contains({{self}}, {{arg0}})'],
      ['within', 'ST_Within({{self}}, {{arg0}})'],
      ['intersects', 'ST_Intersects({{self}}, {{arg0}})'],
      ['intersectsBbox', '({{self}} && {{arg0}})'],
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

  it('dwithin impl has three-argument template', () => {
    const op = postgisDescriptor.queryOperations!()['dwithin'];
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

  it('propagates nullability from operands to returns', () => {
    const operations = postgisDescriptor.queryOperations!();
    const nonNull = geometryExpr({ type: 'Point', coordinates: [0, 0] });
    const nullable = {
      ...nonNull,
      returnType: { codecId: geometryCodec.codecId, nullable: true },
    };

    const binaryCases: ReadonlyArray<readonly [string, string]> = [
      ['distance', 'pg/float8@1'],
      ['distanceSphere', 'pg/float8@1'],
      ['contains', 'pg/bool@1'],
      ['within', 'pg/bool@1'],
      ['intersects', 'pg/bool@1'],
      ['intersectsBbox', 'pg/bool@1'],
    ];

    for (const [method, codecId] of binaryCases) {
      const op = operations[method]!;
      const nnAst = (
        op.impl(nonNull as never, nonNull as never) as unknown as { buildAst(): OperationExpr }
      ).buildAst();
      expect(nnAst.returns).toEqual({ codecId, nullable: false });

      const nSelfAst = (
        op.impl(nullable as never, nonNull as never) as unknown as { buildAst(): OperationExpr }
      ).buildAst();
      expect(nSelfAst.returns).toEqual({ codecId, nullable: true });

      const nOtherAst = (
        op.impl(nonNull as never, nullable as never) as unknown as { buildAst(): OperationExpr }
      ).buildAst();
      expect(nOtherAst.returns).toEqual({ codecId, nullable: true });
    }

    const dwithinOp = operations['dwithin']!;
    const nnDwithin = (
      dwithinOp.impl(nonNull as never, nonNull as never, 1000 as never) as unknown as {
        buildAst(): OperationExpr;
      }
    ).buildAst();
    expect(nnDwithin.returns).toEqual({ codecId: 'pg/bool@1', nullable: false });

    const nSelfDwithin = (
      dwithinOp.impl(nullable as never, nonNull as never, 1000 as never) as unknown as {
        buildAst(): OperationExpr;
      }
    ).buildAst();
    expect(nSelfDwithin.returns).toEqual({ codecId: 'pg/bool@1', nullable: true });

    const nDistDwithin = (
      dwithinOp.impl(nonNull as never, nonNull as never, null as never) as unknown as {
        buildAst(): OperationExpr;
      }
    ).buildAst();
    expect(nDistDwithin.returns).toEqual({ codecId: 'pg/bool@1', nullable: true });
  });

  it('binary impls thread the column codec from self onto the user-value ParamRef', () => {
    const operations = postgisDescriptor.queryOperations!();
    const columnSelf = {
      codec: geometryCodec,
      returnType: { codecId: 'pg/geometry@1', nullable: false, codec: geometryCodec },
      buildAst: () => ColumnRef.of('cafe', 'location'),
    };
    const binaryMethods = [
      'distance',
      'distanceSphere',
      'contains',
      'within',
      'intersects',
      'intersectsBbox',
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

  it('dwithin threads the column codec onto its geometry arg', () => {
    const op = postgisDescriptor.queryOperations!()['dwithin'];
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
    expect(forGeometry?.get('distance')).toBeDefined();
    expect(forGeometry?.get('dwithin')).toBeDefined();
    expect(forGeometry?.get('intersectsBbox')).toBeDefined();
  });
});
