import {
  buildOperation,
  type CodecTypesBase,
  returnsNullWithOperands,
  toExpr,
} from '@internal/sql-relational-core/expression';
import { PG_INT4_CODEC_ID, PG_TEXT_CODEC_ID } from '@internal/target-postgres/codec-ids';
import type { QueryOperationTypes } from '../types/operation-types';

const TEXT_REF = { codecId: PG_TEXT_CODEC_ID } as const;
const INT4_REF = { codecId: PG_INT4_CODEC_ID } as const;

type Argument = 'text' | 'int4';

const argumentRefs = { text: TEXT_REF, int4: INT4_REF } as const;

function textualOperation<Result extends string>(
  method: string,
  template: string,
  result: Result,
  ...argumentTypes: readonly Argument[]
) {
  return {
    self: { traits: ['textual'] },
    impl: (self: unknown, ...rest: readonly unknown[]) =>
      buildOperation({
        method,
        args: [
          toExpr(self, TEXT_REF),
          ...argumentTypes.map((type, index) => toExpr(rest[index], argumentRefs[type])),
        ],
        returns: returnsNullWithOperands(result, [self, ...rest]),
        lowering: { targetFamily: 'sql', template },
      }),
  } as const;
}

export function fuzzystrmatchQueryOperations<CT extends CodecTypesBase>(): QueryOperationTypes<CT> {
  return {
    fuzzyLevenshtein: textualOperation(
      'fuzzyLevenshtein',
      'levenshtein({{self}}, {{arg0}})',
      PG_INT4_CODEC_ID,
      'text',
    ),
    fuzzyLevenshteinLessEqual: textualOperation(
      'fuzzyLevenshteinLessEqual',
      'levenshtein_less_equal({{self}}, {{arg0}}, {{arg1}})',
      PG_INT4_CODEC_ID,
      'text',
      'int4',
    ),
    fuzzySoundex: textualOperation('fuzzySoundex', 'soundex({{self}})', PG_TEXT_CODEC_ID),
    fuzzyDifference: textualOperation(
      'fuzzyDifference',
      'difference({{self}}, {{arg0}})',
      PG_INT4_CODEC_ID,
      'text',
    ),
    fuzzyMetaphone: textualOperation(
      'fuzzyMetaphone',
      'metaphone({{self}}, {{arg0}})',
      PG_TEXT_CODEC_ID,
      'int4',
    ),
    fuzzyDmetaphone: textualOperation('fuzzyDmetaphone', 'dmetaphone({{self}})', PG_TEXT_CODEC_ID),
    fuzzyDmetaphoneAlt: textualOperation(
      'fuzzyDmetaphoneAlt',
      'dmetaphone_alt({{self}})',
      PG_TEXT_CODEC_ID,
    ),
  };
}
