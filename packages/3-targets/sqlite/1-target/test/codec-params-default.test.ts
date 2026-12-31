import { type CodecRef, dataTypeId } from '@internal/framework-components/codec';
import { LiteralExpr, type ProjectionExpr } from '@internal/sql-relational-core/ast';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import { expect, it } from 'vitest';
import { SqliteCodecDescriptor } from '../src/core/codec-descriptor';

interface VectorParams {
  readonly length: number;
  readonly metric?: string;
}

class DefaultingDescriptor extends SqliteCodecDescriptor<VectorParams> {
  override readonly dataType = dataTypeId('demo/vector');
  override readonly codecId = 'demo/vector@1';
  override readonly traits = [] as const;
  override readonly paramsSchema: StandardSchemaV1<VectorParams> = {
    '~standard': {
      version: 1,
      vendor: 'test',
      validate: (value) => ({ value: Object.assign(value as VectorParams, { metric: 'l2' }) }),
    },
  };
  readonly projected: VectorParams[] = [];
  protected override jsonProjection(expression: ProjectionExpr, params: VectorParams) {
    this.projected.push(params);
    return expression;
  }
  override factory(): never {
    throw new Error('not used');
  }
}

it('projects a column whose schema fills in a default by writing to its input, also when every query shares the parameters', () => {
  const descriptor = new DefaultingDescriptor();
  const typeParams = Object.freeze({ length: 3 });
  const ref: CodecRef = Object.freeze({ codecId: descriptor.codecId, typeParams });

  descriptor.projectJson(LiteralExpr.of(null), ref);

  expect(descriptor.projected).toEqual([{ length: 3, metric: 'l2' }]);
  expect(typeParams).toEqual({ length: 3 });
});
