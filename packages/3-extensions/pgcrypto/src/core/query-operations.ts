import {
  buildOperation,
  type CodecTypesBase,
  toExpr,
} from '@internal/sql-relational-core/expression';
import {
  PG_BYTEA_CODEC_ID,
  PG_INT4_CODEC_ID,
  PG_TEXT_CODEC_ID,
} from '@internal/target-postgres/codec-ids';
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

/** Calls the pgcrypto function with the arguments given, leaving out the optional ones at the end that are absent. */
function call<Result extends string>(
  method: string,
  sqlFunction: string,
  result: Result,
  ...args: readonly (Argument | undefined)[]
) {
  const given = args.filter((argument) => argument !== undefined);
  const placeholders = given.map((_, index) => (index === 0 ? '{{self}}' : `{{arg${index - 1}}}`));
  return buildOperation({
    method,
    args: given.map(({ value, codec }) => toExpr(value, codec)),
    returns: { codecId: result, nullable: false },
    lowering: { targetFamily: 'sql', template: `${sqlFunction}(${placeholders.join(', ')})` },
  });
}

const optional = (argument: (value: unknown) => Argument, value: unknown) =>
  value === undefined ? undefined : argument(value);

const TEXTUAL = { traits: ['textual'] } as const;

export function pgcryptoQueryOperations<CT extends CodecTypesBase>(): QueryOperationTypes<CT> {
  return {
    pgcryptoDigest: {
      self: TEXTUAL,
      impl: (data, algorithm) =>
        call('pgcryptoDigest', 'digest', PG_BYTEA_CODEC_ID, text(data), text(algorithm)),
    },
    pgcryptoHmac: {
      self: TEXTUAL,
      impl: (data, key, algorithm) =>
        call('pgcryptoHmac', 'hmac', PG_BYTEA_CODEC_ID, text(data), text(key), text(algorithm)),
    },
    pgcryptoCrypt: {
      self: TEXTUAL,
      impl: (password, salt) =>
        call('pgcryptoCrypt', 'crypt', PG_TEXT_CODEC_ID, text(password), text(salt)),
    },
    pgcryptoGenSalt: {
      impl: (type, iterationCount) =>
        call(
          'pgcryptoGenSalt',
          'gen_salt',
          PG_TEXT_CODEC_ID,
          text(type),
          optional(int4, iterationCount),
        ),
    },
    pgcryptoPgpSymEncrypt: {
      self: TEXTUAL,
      impl: (data, passphrase, options) =>
        call(
          'pgcryptoPgpSymEncrypt',
          'pgp_sym_encrypt',
          PG_BYTEA_CODEC_ID,
          text(data),
          text(passphrase),
          optional(text, options),
        ),
    },
    pgcryptoPgpSymDecrypt: {
      self: BYTEA_REF,
      impl: (message, passphrase, options) =>
        call(
          'pgcryptoPgpSymDecrypt',
          'pgp_sym_decrypt',
          PG_TEXT_CODEC_ID,
          bytea(message),
          text(passphrase),
          optional(text, options),
        ),
    },
    pgcryptoGenRandomBytes: {
      impl: (count) =>
        call('pgcryptoGenRandomBytes', 'gen_random_bytes', PG_BYTEA_CODEC_ID, int4(count)),
    },
  };
}
