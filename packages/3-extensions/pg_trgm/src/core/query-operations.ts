import { buildOperation, toExpr } from '@internal/sql-relational-core/expression';
import {
  PG_BOOL_CODEC_ID,
  PG_FLOAT4_CODEC_ID,
  PG_TEXT_CODEC_ID,
} from '@internal/target-postgres/codec-ids';
import type { QueryOperationTypes } from '../types/operation-types';

type CodecTypesBase = Record<string, { readonly input: unknown; readonly output: unknown }>;

const TEXT_REF = { codecId: PG_TEXT_CODEC_ID } as const;

/**
 * An operation on two texts. `{{self}}` is the field; a plain value on either side is bound as `text`.
 *
 * pg_trgm's word operators take the text searched for on the left (`'word' <% title`). These templates use the commutator with the field on the left (`title %> 'word'`), which reads in the order of `title.trgmWordSimilar('word')` and is the form a trigram index matches.
 */
function textualOperation<Result extends string>(method: string, template: string, result: Result) {
  return {
    self: { traits: ['textual'] },
    impl: (self: unknown, other: unknown) =>
      buildOperation({
        method,
        args: [toExpr(self, TEXT_REF), toExpr(other, TEXT_REF)],
        returns: { codecId: result, nullable: false },
        lowering: { targetFamily: 'sql', template },
      }),
  } as const;
}

export function pgTrgmQueryOperations<CT extends CodecTypesBase>(): QueryOperationTypes<CT> {
  return {
    trgmSimilarity: textualOperation(
      'trgmSimilarity',
      'similarity({{self}}, {{arg0}})',
      PG_FLOAT4_CODEC_ID,
    ),
    trgmWordSimilarity: textualOperation(
      'trgmWordSimilarity',
      'word_similarity({{arg0}}, {{self}})',
      PG_FLOAT4_CODEC_ID,
    ),
    trgmStrictWordSimilarity: textualOperation(
      'trgmStrictWordSimilarity',
      'strict_word_similarity({{arg0}}, {{self}})',
      PG_FLOAT4_CODEC_ID,
    ),
    trgmSimilar: textualOperation('trgmSimilar', '{{self}} % {{arg0}}', PG_BOOL_CODEC_ID),
    trgmWordSimilar: textualOperation('trgmWordSimilar', '{{self}} %> {{arg0}}', PG_BOOL_CODEC_ID),
    trgmStrictWordSimilar: textualOperation(
      'trgmStrictWordSimilar',
      '{{self}} %>> {{arg0}}',
      PG_BOOL_CODEC_ID,
    ),
    trgmDistance: textualOperation('trgmDistance', '{{self}} <-> {{arg0}}', PG_FLOAT4_CODEC_ID),
    trgmWordDistance: textualOperation(
      'trgmWordDistance',
      '{{self}} <->> {{arg0}}',
      PG_FLOAT4_CODEC_ID,
    ),
    trgmStrictWordDistance: textualOperation(
      'trgmStrictWordDistance',
      '{{self}} <->>> {{arg0}}',
      PG_FLOAT4_CODEC_ID,
    ),
  };
}
