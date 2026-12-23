import {
  buildOperation,
  type CodecTypesBase,
  returnsNullOnNullInput,
  toExpr,
} from '@internal/sql-relational-core/expression';
import {
  PG_BOOL_CODEC_ID,
  PG_FLOAT8_CODEC_ID,
  PG_INT4_CODEC_ID,
} from '@internal/target-postgres/codec-ids';
import type { QueryOperationTypes } from '../types/operation-types';
import { CUBE_CODEC_ID } from './constants';

const CUBE_REF = { codecId: CUBE_CODEC_ID } as const;
const INT4_REF = { codecId: PG_INT4_CODEC_ID } as const;

const SELF = { codecId: CUBE_CODEC_ID } as const;

function operation<Result extends string>(
  method: string,
  template: string,
  result: Result,
  args: readonly { readonly ref: { readonly codecId: string }; readonly value: unknown }[],
  self: unknown,
) {
  return buildOperation({
    method,
    args: [toExpr(self, CUBE_REF), ...args.map(({ ref, value }) => toExpr(value, ref))],
    returns: returnsNullOnNullInput(result, [self, ...args.map(({ value }) => value)]),
    lowering: { targetFamily: 'sql', template },
  });
}

function infix<Result extends string>(method: string, operator: string, result: Result) {
  return {
    self: SELF,
    impl: (self: unknown, other: unknown) =>
      operation(
        method,
        `(({{self}}) ${operator} ({{arg0}}))`,
        result,
        [{ ref: CUBE_REF, value: other }],
        self,
      ),
  } as const;
}

function corner(method: string, sqlName: string) {
  return {
    self: SELF,
    impl: (self: unknown, coordinate: unknown) =>
      operation(
        method,
        `${sqlName}({{self}}, {{arg0}})`,
        PG_FLOAT8_CODEC_ID,
        [{ ref: INT4_REF, value: coordinate }],
        self,
      ),
  } as const;
}

export function cubeQueryOperations<CT extends CodecTypesBase>(): QueryOperationTypes<CT> {
  return {
    cubeDistance: infix('cubeDistance', '<->', PG_FLOAT8_CODEC_ID),
    cubeContains: infix('cubeContains', '@>', PG_BOOL_CODEC_ID),
    cubeContainedIn: infix('cubeContainedIn', '<@', PG_BOOL_CODEC_ID),
    cubeOverlaps: infix('cubeOverlaps', '&&', PG_BOOL_CODEC_ID),
    cubeDim: {
      self: SELF,
      impl: (self: unknown) =>
        operation('cubeDim', 'cube_dim({{self}})', PG_INT4_CODEC_ID, [], self),
    },
    cubeLlCoord: corner('cubeLlCoord', 'cube_ll_coord'),
    cubeUrCoord: corner('cubeUrCoord', 'cube_ur_coord'),
  };
}
