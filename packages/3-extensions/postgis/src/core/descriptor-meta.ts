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
import type { CodecTypes } from '../types/codec-types';
import type { QueryOperationTypes, QueryOperationTypesForCodecs } from '../types/operation-types';
import { postgisAuthoringTypes } from './authoring';
import { postgisDataTypes } from './data-types';
import { moduleBase } from './module-base';
import { postgisCodecRegistry } from './registry';

const postgisTypeId = 'pg/geometry@1' as const;

type CodecTypesBase = Record<string, { readonly input: unknown; readonly output: unknown }>;

/**
 * Build the PostGIS query operations exposed on `geometry` columns.
 *
 * Each operation lowers to a function-template that the SQL renderer
 * stitches into the surrounding statement (`{{self}}` is the receiver,
 * `{{argN}}` are the call arguments). All templates rely on the implicit
 * `geometry`/`float8`/`bool` casts already wired up by the SQL family —
 * we only add the PostGIS-specific function names.
 */
export function postgisQueryOperations<CT extends CodecTypesBase>(): QueryOperationTypes<CT> {
  const binaryOp = <CodecId extends 'pg/float8@1' | 'pg/bool@1'>(
    method: string,
    codecId: CodecId,
    template: string,
  ) => ({
    self: { codecId: postgisTypeId },
    impl: <
      Self extends CodecExpression<'pg/geometry@1', boolean, CT>,
      Other extends CodecExpression<'pg/geometry@1', boolean, CT>,
    >(
      self: Self,
      other: Other,
    ): Expression<{ codecId: CodecId; nullable: OperandNullable<Self | Other> }> => {
      const selfCodec = codecOf(self);
      return blindCast<
        Expression<{ codecId: CodecId; nullable: OperandNullable<Self | Other> }>,
        'anyNullable computes OperandNullable from operands at runtime'
      >(
        buildOperation({
          method,
          args: [toExpr(self, selfCodec), toExpr(other, selfCodec)],
          returns: {
            codecId,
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
    distance: binaryOp('distance', 'pg/float8@1', 'ST_Distance({{self}}, {{arg0}})'),
    distanceSphere: binaryOp(
      'distanceSphere',
      'pg/float8@1',
      'ST_DistanceSphere({{self}}, {{arg0}})',
    ),
    dwithin: {
      self: { codecId: postgisTypeId },
      impl: <
        Self extends CodecExpression<'pg/geometry@1', boolean, CT>,
        Other extends CodecExpression<'pg/geometry@1', boolean, CT>,
        Distance extends CodecExpression<'pg/float8@1', boolean, CT>,
      >(
        self: Self,
        other: Other,
        distance: Distance,
      ): Expression<{
        codecId: 'pg/bool@1';
        nullable: OperandNullable<Self | Other | Distance>;
      }> => {
        const selfCodec = codecOf(self);
        return blindCast<
          Expression<{
            codecId: 'pg/bool@1';
            nullable: OperandNullable<Self | Other | Distance>;
          }>,
          'anyNullable computes OperandNullable from operands at runtime'
        >(
          buildOperation({
            method: 'dwithin',
            args: [
              toExpr(self, selfCodec),
              toExpr(other, selfCodec),
              toExpr(distance, { codecId: 'pg/float8@1' }),
            ],
            returns: {
              codecId: 'pg/bool@1',
              nullable: anyNullable([self, other, distance]),
            },
            lowering: {
              targetFamily: 'sql',
              template: 'ST_DWithin({{self}}, {{arg0}}, {{arg1}})',
            },
          }),
        );
      },
    },
    contains: binaryOp('contains', 'pg/bool@1', 'ST_Contains({{self}}, {{arg0}})'),
    within: binaryOp('within', 'pg/bool@1', 'ST_Within({{self}}, {{arg0}})'),
    intersects: binaryOp('intersects', 'pg/bool@1', 'ST_Intersects({{self}}, {{arg0}})'),
    intersectsBbox: binaryOp('intersectsBbox', 'pg/bool@1', '({{self}} && {{arg0}})'),
  };
}

const postgisPackMetaBase = {
  kind: 'extension',
  id: 'postgis',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
  authoring: {
    type: postgisAuthoringTypes,
  },
  dataTypes: postgisDataTypes,
  types: {
    codecTypes: {
      codecDescriptors: Array.from(postgisCodecRegistry.values()),
      import: {
        package: `${moduleBase}/codec-types`,
        named: 'CodecTypes',
        alias: 'PostgisTypes',
      },
    },
    queryOperationTypes: {
      import: {
        package: `${moduleBase}/operation-types`,
        named: 'QueryOperationTypes',
        alias: 'PostgisQueryOperationTypes',
      },
    },
  },
} as const;

export const postgisPackMeta: typeof postgisPackMetaBase & {
  readonly __codecTypes?: CodecTypes;
  readonly __queryOperationTypes?: QueryOperationTypesForCodecs;
} = postgisPackMetaBase;
