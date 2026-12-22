import type { CodecRef } from '@internal/framework-components/codec';
import {
  buildOperation,
  codecOf,
  returnsNullWithOperands,
  toExpr,
} from '@internal/sql-relational-core/expression';
import { ifDefined } from '@internal/utils/defined';
import type {
  QueryOperationTypes,
  VectorDistance,
  VectorDistanceOptions,
  VectorFunction,
} from '../types/operation-types';
import { VECTOR_CODEC_ID } from './constants';
import { pgVectorError } from './errors';
import { shownValue } from './shown-value';

type CodecTypesBase = Record<string, { readonly input: unknown; readonly output: unknown }>;

const INT4_REF = { codecId: 'pg/int4@1' } as const;
const VECTOR_REF = { codecId: VECTOR_CODEC_ID } as const;

/** The codec of the first vector: an expression's own, or the vector codec for a plain array. */
function vectorCodecOf(self: unknown): CodecRef {
  return codecOf(self) ?? VECTOR_REF;
}

function dimensionOf(codec: CodecRef | undefined): number | undefined {
  const typeParams = codec?.typeParams;
  if (typeof typeParams !== 'object' || typeParams === null || Array.isArray(typeParams)) {
    return undefined;
  }
  const length = Object.hasOwn(typeParams, 'length')
    ? Reflect.get(typeParams, 'length')
    : undefined;
  return typeof length === 'number' && Number.isInteger(length) && length > 0 ? length : undefined;
}

/** The type both vectors are cast to at half precision: `halfvec(n)` with the first vector's dimension, so the expression matches an index declared on `("column"::halfvec(n))`; plain `halfvec` when the dimension is not known. */
function halfPrecisionType(
  method: string,
  codec: CodecRef | undefined,
  options: VectorDistanceOptions | undefined,
): string | undefined {
  const precision: unknown = options?.precision;
  if (precision === undefined) return undefined;
  if (precision !== 'half') {
    throw pgVectorError(
      'RUNTIME.ARGUMENT_INVALID',
      `${method}: the precision ${shownValue(precision)} is not one pgvector knows. Pass { precision: 'half' }, or leave the option out.`,
      { meta: { helper: method, argument: 'options', received: precision } },
    );
  }
  const length = dimensionOf(codec);
  return length !== undefined ? `halfvec(${length})` : 'halfvec';
}

/** Writes a distance from its two operands, each already in parentheses. The result is in parentheses too, so that it stays together inside a larger expression. */
type DistanceTemplate = (self: string, other: string) => string;

function distance<CT extends CodecTypesBase>(
  method: string,
  template: DistanceTemplate,
): VectorDistance<CT> {
  return {
    self: { codecId: VECTOR_CODEC_ID },
    impl: (self: unknown, other: unknown, options?: VectorDistanceOptions) => {
      const selfCodec = vectorCodecOf(self);
      const cast = halfPrecisionType(method, selfCodec, options);
      const operand = (placeholder: string) =>
        cast === undefined ? `(${placeholder})` : `(${placeholder})::${cast}`;
      return buildOperation({
        method,
        args: [toExpr(self, selfCodec), toExpr(other, selfCodec)],
        returns: returnsNullWithOperands('pg/float8@1', [self, other]),
        lowering: {
          targetFamily: 'sql',
          template: template(operand('{{self}}'), operand('{{arg0}}')),
        },
      });
    },
  };
}

function vectorFunction<CT extends CodecTypesBase, Result extends string>(
  method: string,
  sqlFunction: string,
  codecId: Result,
): VectorFunction<CT, Result> {
  return {
    self: { codecId: VECTOR_CODEC_ID },
    impl: (self: unknown) =>
      buildOperation({
        method,
        args: [toExpr(self, vectorCodecOf(self))],
        returns: returnsNullWithOperands(codecId, [self]),
        lowering: { targetFamily: 'sql', template: `${sqlFunction}({{self}})` },
      }),
  };
}

export function pgvectorQueryOperations<CT extends CodecTypesBase>(): QueryOperationTypes<CT> {
  return {
    cosineDistance: distance('cosineDistance', (a, b) => `(${a} <=> ${b})`),
    cosineSimilarity: distance('cosineSimilarity', (a, b) => `(1 - (${a} <=> ${b}))`),
    l2Distance: distance('l2Distance', (a, b) => `(${a} <-> ${b})`),
    negativeInnerProduct: distance('negativeInnerProduct', (a, b) => `(${a} <#> ${b})`),
    innerProduct: distance('innerProduct', (a, b) => `((${a} <#> ${b}) * -1)`),
    l1Distance: distance('l1Distance', (a, b) => `(${a} <+> ${b})`),
    vectorDims: vectorFunction('vectorDims', 'vector_dims', 'pg/int4@1'),
    vectorNorm: vectorFunction('vectorNorm', 'vector_norm', 'pg/float8@1'),
    l2Normalize: {
      self: { codecId: VECTOR_CODEC_ID },
      impl: (self: unknown) => {
        const selfCodec = vectorCodecOf(self);
        return buildOperation({
          method: 'l2Normalize',
          args: [toExpr(self, selfCodec)],
          returns: {
            ...returnsNullWithOperands(VECTOR_CODEC_ID, [self]),
            ...ifDefined('codec', selfCodec),
          },
          lowering: { targetFamily: 'sql', template: 'l2_normalize({{self}})' },
        });
      },
    },
    subvector: {
      self: { codecId: VECTOR_CODEC_ID },
      impl: (self: unknown, start: unknown, count: unknown) =>
        buildOperation({
          method: 'subvector',
          args: [
            toExpr(self, vectorCodecOf(self)),
            toExpr(start, INT4_REF),
            toExpr(count, INT4_REF),
          ],
          returns: returnsNullWithOperands(VECTOR_CODEC_ID, [self, start, count]),
          lowering: { targetFamily: 'sql', template: 'subvector({{self}}, {{arg0}}, {{arg1}})' },
        }),
    },
    binaryQuantize: vectorFunction('binaryQuantize', 'binary_quantize', 'pg/bit@1'),
  };
}
