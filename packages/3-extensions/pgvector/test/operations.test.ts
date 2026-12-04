import type { CodecRef } from '@internal/framework-components/codec';
import { createSqlOperationRegistry } from '@internal/sql-operations';
import { OperationExpr, ParamRef } from '@internal/sql-relational-core/ast';
import { describe, expect, it } from 'vitest';
import pgvectorDescriptor from '../src/exports/runtime';

function vectorExpr(value: number[], codec: CodecRef) {
  const ref = ParamRef.of(value, { codec });
  return { returnType: { codecId: codec.codecId, nullable: false }, buildAst: () => ref, codec };
}

describe('pgvector operations', () => {
  it('descriptor contributes the pg/vector@1 codec descriptor', () => {
    const descriptors = pgvectorDescriptor.codecs();
    expect(descriptors).toBeDefined();
    expect(descriptors.length).toBe(1);

    const vectorDescriptor = descriptors.find((d) => d.codecId === 'pg/vector@1');
    expect(vectorDescriptor).toBeDefined();
    expect(vectorDescriptor?.codecId).toBe('pg/vector@1');
  });

  it('descriptor provides query operations whose impls build AST with lowering', () => {
    const operations = pgvectorDescriptor.queryOperations!();
    expect(operations).toBeDefined();
    expect(Object.keys(operations).sort()).toEqual(['cosineDistance', 'cosineSimilarity']);

    const vectorCodec: CodecRef = { codecId: 'pg/vector@1', typeParams: { length: 2 } };
    const cosineDistanceOp = operations['cosineDistance'];
    expect(cosineDistanceOp).toBeDefined();
    const distExpr = cosineDistanceOp?.impl(
      vectorExpr([1, 2], vectorCodec) as never,
      vectorExpr([3, 4], vectorCodec) as never,
    ) as unknown as { buildAst(): OperationExpr };
    const distAst = distExpr.buildAst();
    expect(distAst).toBeInstanceOf(OperationExpr);
    expect(distAst.lowering).toEqual({
      targetFamily: 'sql',
      template: '{{self}} <=> {{arg0}}',
    });

    const cosineSimilarityOp = operations['cosineSimilarity'];
    expect(cosineSimilarityOp).toBeDefined();
    const simExpr = cosineSimilarityOp?.impl(
      vectorExpr([1, 2], vectorCodec) as never,
      vectorExpr([3, 4], vectorCodec) as never,
    ) as unknown as { buildAst(): OperationExpr };
    const simAst = simExpr.buildAst();
    expect(simAst).toBeInstanceOf(OperationExpr);
    expect(simAst.lowering).toEqual({
      targetFamily: 'sql',
      template: '1 - ({{self}} <=> {{arg0}})',
    });
  });

  it('propagates nullability from operands to returns', () => {
    const operations = pgvectorDescriptor.queryOperations!();
    const vectorCodec: CodecRef = { codecId: 'pg/vector@1', typeParams: { length: 2 } };
    const nonNull = vectorExpr([1, 2], vectorCodec);
    const nullable = {
      ...nonNull,
      returnType: { codecId: vectorCodec.codecId, nullable: true },
    };

    for (const method of ['cosineDistance', 'cosineSimilarity'] as const) {
      const op = operations[method]!;
      const nnAst = (
        op.impl(nonNull as never, nonNull as never) as unknown as { buildAst(): OperationExpr }
      ).buildAst();
      expect(nnAst.returns).toEqual({ codecId: 'pg/float8@1', nullable: false });

      const nSelfAst = (
        op.impl(nullable as never, nonNull as never) as unknown as { buildAst(): OperationExpr }
      ).buildAst();
      expect(nSelfAst.returns).toEqual({ codecId: 'pg/float8@1', nullable: true });

      const nOtherAst = (
        op.impl(nonNull as never, nullable as never) as unknown as { buildAst(): OperationExpr }
      ).buildAst();
      expect(nOtherAst.returns).toEqual({ codecId: 'pg/float8@1', nullable: true });
    }
  });

  it('operations can be registered in registry', () => {
    const operations = pgvectorDescriptor.queryOperations!();

    const registry = createSqlOperationRegistry();
    for (const [name, op] of Object.entries(operations)) {
      registry.register(name, op, 'pgvector');
    }

    const forVector = registry.settle([], 'postgres').byCodecId.get('pg/vector@1');
    expect(forVector?.get('cosineDistance')).toBeDefined();
    expect(forVector?.get('cosineSimilarity')).toBeDefined();
  });

  it('descriptor materializes a runtime codec when its factory is called', () => {
    const descriptors = pgvectorDescriptor.codecs();
    const vectorDescriptor = descriptors.find((d) => d.codecId === 'pg/vector@1');
    expect(vectorDescriptor).toBeDefined();

    const codec = vectorDescriptor!.factory({ length: 3 })({ name: '<test>' });
    expect(codec.id).toBe('pg/vector@1');
  });
});
