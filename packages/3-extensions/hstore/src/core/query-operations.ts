import {
  buildOperation,
  type CodecTypesBase,
  returnsNullOnNullInput,
  toExpr,
} from '@internal/sql-relational-core/expression';
import {
  PG_BOOL_CODEC_ID,
  PG_JSONB_CODEC_ID,
  PG_TEXT_CODEC_ID,
} from '@internal/target-postgres/codec-ids';
import type { QueryOperationTypes } from '../types/operation-types';
import { HSTORE_CODEC_ID } from './constants';

const HSTORE_REF = { codecId: HSTORE_CODEC_ID } as const;
const KEY_REF = { codecId: PG_TEXT_CODEC_ID } as const;
const KEYS_REF = { codecId: PG_TEXT_CODEC_ID, many: true } as const;

type Operand = {
  readonly ref: typeof KEY_REF | typeof KEYS_REF | typeof HSTORE_REF;
  readonly value: unknown;
};

type Result = {
  readonly codecId: string;
  readonly nullable: boolean;
  readonly many?: true;
  readonly elementNullable?: boolean;
  readonly codec?: { readonly codecId: string; readonly many: true };
};

/** The `returns` of a result from the operands as the caller gave them. */
type Returns<R extends Result> = (operands: readonly unknown[]) => R;

const strict =
  <CodecId extends string>(codecId: CodecId) =>
  (operands: readonly unknown[]) =>
    returnsNullOnNullInput(codecId, operands);

const textList =
  <const ElementNullable extends boolean>(elementNullable: ElementNullable) =>
  (operands: readonly unknown[]) =>
    ({
      ...returnsNullOnNullInput(PG_TEXT_CODEC_ID, operands),
      many: true,
      elementNullable,
      codec: KEYS_REF,
    }) as const;

function operation<R extends Result>(
  method: string,
  template: string,
  returns: Returns<R>,
  self: unknown,
  argument?: Operand,
) {
  const selfExpr = toExpr(self, HSTORE_REF);
  return buildOperation({
    method,
    args: argument === undefined ? [selfExpr] : [selfExpr, toExpr(argument.value, argument.ref)],
    returns: returns(argument === undefined ? [self] : [self, argument.value]),
    lowering: { targetFamily: 'sql', template },
  });
}

function infix<R extends Result>(
  method: string,
  operator: string,
  ref: Operand['ref'],
  returns: Returns<R>,
) {
  return {
    self: HSTORE_REF,
    impl: (self: unknown, value: unknown) =>
      operation(method, `(({{self}}) ${operator} ({{arg0}}))`, returns, self, { ref, value }),
  } as const;
}

function func<R extends Result>(method: string, name: string, returns: Returns<R>) {
  return {
    self: HSTORE_REF,
    impl: (self: unknown) => operation(method, `${name}({{self}})`, returns, self),
  } as const;
}

export function hstoreQueryOperations<CT extends CodecTypesBase>(): QueryOperationTypes<CT> {
  const boolean = strict(PG_BOOL_CODEC_ID);
  const textOrNull = () => ({ codecId: PG_TEXT_CODEC_ID, nullable: true }) as const;
  return {
    get: infix('get', '->', KEY_REF, textOrNull),
    hasKey: infix('hasKey', '?', KEY_REF, boolean),
    hasAllKeys: infix('hasAllKeys', '?&', KEYS_REF, boolean),
    hasAnyKeys: infix('hasAnyKeys', '?|', KEYS_REF, boolean),
    contains: infix('contains', '@>', HSTORE_REF, boolean),
    containedIn: infix('containedIn', '<@', HSTORE_REF, boolean),
    keys: func('keys', 'akeys', textList(false)),
    values: func('values', 'avals', textList(true)),
    toJsonb: func('toJsonb', 'hstore_to_jsonb', strict(PG_JSONB_CODEC_ID)),
  };
}
