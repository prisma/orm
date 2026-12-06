import {
  anyNullable,
  buildOperation,
  type CodecExpression,
  codecOf,
  type Expression,
  type OperandNullable,
  toExpr,
} from '@internal/sql-relational-core/expression';
import { blindCast } from '@internal/utils/casts';
import type { CodecTypes, ParameterizedOutputTypesForTypeParams } from '../types/codec-types';
import type { QueryOperationTypes, QueryOperationTypesForCodecs } from '../types/operation-types';
import { pgvectorAuthoringTypes } from './authoring';
import { pgvectorDataTypes } from './data-types';
import { moduleBase } from './module-base';
import { pgvectorCodecRegistry } from './registry';

const pgvectorTypeId = 'pg/vector@1' as const;

type CodecTypesBase = Record<string, { readonly input: unknown; readonly output: unknown }>;

export function pgvectorQueryOperations<CT extends CodecTypesBase>(): QueryOperationTypes<CT> {
  const vectorOp = (method: string, template: string) => ({
    self: { codecId: pgvectorTypeId },
    impl: <
      Self extends CodecExpression<'pg/vector@1', boolean, CT>,
      Other extends CodecExpression<'pg/vector@1', boolean, CT>,
    >(
      self: Self,
      other: Other,
    ): Expression<{ codecId: 'pg/float8@1'; nullable: OperandNullable<Self | Other> }> => {
      const selfCodec = codecOf(self);
      return blindCast<
        Expression<{ codecId: 'pg/float8@1'; nullable: OperandNullable<Self | Other> }>,
        'anyNullable computes OperandNullable from operands at runtime'
      >(
        buildOperation({
          method,
          args: [toExpr(self, selfCodec), toExpr(other, selfCodec)],
          returns: {
            codecId: 'pg/float8@1',
            nullable: anyNullable([self, other]),
          },
          lowering: {
            targetFamily: 'sql',
            template,
          },
        }),
      );
    },
  });
  return {
    cosineDistance: vectorOp('cosineDistance', '{{self}} <=> {{arg0}}'),
    cosineSimilarity: vectorOp('cosineSimilarity', '1 - ({{self}} <=> {{arg0}})'),
  };
}

const pgvectorPackMetaBase = {
  kind: 'extension',
  id: 'pgvector',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
  authoring: {
    type: pgvectorAuthoringTypes,
  },
  dataTypes: pgvectorDataTypes,
  types: {
    codecTypes: {
      codecDescriptors: Array.from(pgvectorCodecRegistry.values()),
      import: {
        package: `${moduleBase}/codec-types`,
        named: 'CodecTypes',
        alias: 'PgVectorTypes',
      },
      parameterizedOutputTypes: {
        package: `${moduleBase}/codec-types`,
        named: 'ParameterizedOutputTypesForTypeParams',
        alias: 'PgVectorParameterizedOutputTypes',
      },
    },
    operationTypes: {
      import: {
        package: `${moduleBase}/operation-types`,
        named: 'OperationTypes',
        alias: 'PgVectorOperationTypes',
      },
    },
    queryOperationTypes: {
      import: {
        package: `${moduleBase}/operation-types`,
        named: 'QueryOperationTypes',
        alias: 'PgVectorQueryOperationTypes',
      },
    },
  },
} as const;

export const pgvectorPackMeta: typeof pgvectorPackMetaBase & {
  readonly __codecTypes?: CodecTypes;
  readonly __queryOperationTypes?: QueryOperationTypesForCodecs;
  readonly __parameterizedOutputTypes?: ParameterizedOutputTypesForTypeParams;
} = pgvectorPackMetaBase;
