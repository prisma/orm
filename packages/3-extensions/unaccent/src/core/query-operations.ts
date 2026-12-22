import {
  buildOperation,
  type CodecTypesBase,
  returnsNullWithOperands,
  toExpr,
} from '@internal/sql-relational-core/expression';
import { PG_TEXT_CODEC_ID } from '@internal/target-postgres/codec-ids';
import type { QueryOperationTypes } from '../types/operation-types';

const TEXT_REF = { codecId: PG_TEXT_CODEC_ID } as const;

export function unaccentQueryOperations<CT extends CodecTypesBase>(): QueryOperationTypes<CT> {
  return {
    unaccent: {
      self: { traits: ['textual'] },
      impl: (self: unknown) =>
        buildOperation({
          method: 'unaccent',
          args: [toExpr(self, TEXT_REF)],
          returns: returnsNullWithOperands(PG_TEXT_CODEC_ID, [self]),
          lowering: { targetFamily: 'sql', template: 'unaccent({{self}})' },
        }),
    },
  };
}
