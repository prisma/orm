import {
  buildOperation,
  type CodecTypesBase,
  returnsNullOnNullInput,
  toExpr,
} from '@internal/sql-relational-core/expression';
import {
  PG_BYTEA_CODEC_ID,
  PG_INT4_CODEC_ID,
  PG_TEXT_CODEC_ID,
} from '@internal/target-postgres/codec-ids';
import { structuredError } from '@internal/utils/structured-error';
import type { QueryOperationTypes } from '../types/operation-types';

const TEXT_REF = { codecId: PG_TEXT_CODEC_ID } as const;
const BYTEA_REF = { codecId: PG_BYTEA_CODEC_ID } as const;
const INT4_REF = { codecId: PG_INT4_CODEC_ID } as const;

interface Argument {
  readonly value: unknown;
  readonly codec: { readonly codecId: string };
}

const text = (value: unknown): Argument => ({ value, codec: TEXT_REF });
const bytea = (value: unknown): Argument => ({ value, codec: BYTEA_REF });
const int4 = (value: unknown): Argument => ({ value, codec: INT4_REF });

/** Calls the pgcrypto function with the arguments given. An `undefined` argument is refused: bound as a parameter it would be `null`, and dropped it would silently take the function's default, such as a weak iteration count in `gen_salt`. */
function call<Result extends string>(
  method: string,
  sqlFunction: string,
  result: Result,
  ...args: readonly [Argument, ...Argument[]]
) {
  const missing = args.findIndex(({ value }) => value === undefined);
  if (missing >= 0) {
    throw structuredError(
      'RUNTIME.ARGUMENT_INVALID',
      `${method} received undefined as argument ${missing + 1}. Pass a value, or leave an optional argument out of the call.`,
      { meta: { helper: method, argument: missing + 1, received: 'undefined' } },
    );
  }
  const [first, ...rest] = args;
  const placeholders = ['{{self}}', ...rest.map((_, index) => `{{arg${index}}}`)];
  const toSqlExpression = ({ value, codec }: Argument) => toExpr(value, codec);
  return buildOperation({
    method,
    args: [toSqlExpression(first), ...rest.map(toSqlExpression)],
    returns: returnsNullOnNullInput(
      result,
      args.map(({ value }) => value),
    ),
    lowering: { targetFamily: 'sql', template: `${sqlFunction}(${placeholders.join(', ')})` },
  });
}

const TEXTUAL = { traits: ['textual'] } as const;

export function pgcryptoQueryOperations<CT extends CodecTypesBase>(): QueryOperationTypes<CT> {
  return {
    pgcryptoDigest: {
      self: TEXTUAL,
      impl: (data: unknown, algorithm: unknown) =>
        call('pgcryptoDigest', 'digest', PG_BYTEA_CODEC_ID, text(data), text(algorithm)),
    },
    pgcryptoHmac: {
      self: TEXTUAL,
      impl: (data: unknown, key: unknown, algorithm: unknown) =>
        call('pgcryptoHmac', 'hmac', PG_BYTEA_CODEC_ID, text(data), text(key), text(algorithm)),
    },
    pgcryptoCrypt: {
      self: TEXTUAL,
      impl: (password: unknown, salt: unknown) =>
        call('pgcryptoCrypt', 'crypt', PG_TEXT_CODEC_ID, text(password), text(salt)),
    },
    pgcryptoGenSalt: {
      impl: (type: unknown, ...iterationCount: readonly unknown[]) =>
        call(
          'pgcryptoGenSalt',
          'gen_salt',
          PG_TEXT_CODEC_ID,
          text(type),
          ...iterationCount.map(int4),
        ),
    },
    pgcryptoPgpSymEncrypt: {
      self: TEXTUAL,
      impl: (data: unknown, passphrase: unknown, ...options: readonly unknown[]) =>
        call(
          'pgcryptoPgpSymEncrypt',
          'pgp_sym_encrypt',
          PG_BYTEA_CODEC_ID,
          text(data),
          text(passphrase),
          ...options.map(text),
        ),
    },
    pgcryptoPgpSymDecrypt: {
      self: BYTEA_REF,
      impl: (message: unknown, passphrase: unknown, ...options: readonly unknown[]) =>
        call(
          'pgcryptoPgpSymDecrypt',
          'pgp_sym_decrypt',
          PG_TEXT_CODEC_ID,
          bytea(message),
          text(passphrase),
          ...options.map(text),
        ),
    },
    pgcryptoGenRandomBytes: {
      impl: (count: unknown) =>
        call('pgcryptoGenRandomBytes', 'gen_random_bytes', PG_BYTEA_CODEC_ID, int4(count)),
    },
  };
}
