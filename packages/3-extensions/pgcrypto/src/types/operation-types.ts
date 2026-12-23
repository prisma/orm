import type { QueryOperationTypesFunction } from '@internal/sql-contract/types';
import type {
  CodecExpression,
  CodecIdsWithTrait,
  CodecTypesBase,
  Expression,
} from '@internal/sql-relational-core/expression';

/**
 * The operations, as an object type of its own: a contract that an application exports then names this type once in its emitted declarations, where a type that resolves to another one is written out in full, past the length TypeScript emits.
 *
 * It must stay a type alias. An interface is not assignable to `Record<string, unknown>`, so the contract would silently have none of these operations.
 */
export type QueryOperationTypes<CT extends CodecTypesBase> = {
  /** `digest(data, algorithm)`: a hash of the text. Not for passwords; use `pgcryptoCrypt`. */
  readonly pgcryptoDigest: {
    readonly self: { readonly traits: readonly ['textual'] };
    readonly impl: {
      (
        data: CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
        algorithm: CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
      ): Expression<{ codecId: 'pg/bytea@1'; nullable: false }>;
      (
        data:
          | Expression<{
              codecId: CodecIdsWithTrait<CT, readonly ['textual']>;
              nullable: boolean;
              many?: never;
            }>
          | CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
        algorithm:
          | Expression<{
              codecId: CodecIdsWithTrait<CT, readonly ['textual']>;
              nullable: boolean;
              many?: never;
            }>
          | CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
      ): Expression<{ codecId: 'pg/bytea@1'; nullable: true }>;
    };
  };
  /** `hmac(data, key, algorithm)`: a keyed hash of the text. */
  readonly pgcryptoHmac: {
    readonly self: { readonly traits: readonly ['textual'] };
    readonly impl: {
      (
        data: CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
        key: CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
        algorithm: CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
      ): Expression<{ codecId: 'pg/bytea@1'; nullable: false }>;
      (
        data:
          | Expression<{
              codecId: CodecIdsWithTrait<CT, readonly ['textual']>;
              nullable: boolean;
              many?: never;
            }>
          | CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
        key:
          | Expression<{
              codecId: CodecIdsWithTrait<CT, readonly ['textual']>;
              nullable: boolean;
              many?: never;
            }>
          | CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
        algorithm:
          | Expression<{
              codecId: CodecIdsWithTrait<CT, readonly ['textual']>;
              nullable: boolean;
              many?: never;
            }>
          | CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
      ): Expression<{ codecId: 'pg/bytea@1'; nullable: true }>;
    };
  };
  /** `crypt(password, salt)`: the password hash. To check a password, pass the stored hash as `salt` and compare the result with it. */
  readonly pgcryptoCrypt: {
    readonly self: { readonly traits: readonly ['textual'] };
    readonly impl: {
      (
        password: CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
        salt: CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
      ): Expression<{ codecId: 'pg/text@1'; nullable: false }>;
      (
        password:
          | Expression<{
              codecId: CodecIdsWithTrait<CT, readonly ['textual']>;
              nullable: boolean;
              many?: never;
            }>
          | CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
        salt:
          | Expression<{
              codecId: CodecIdsWithTrait<CT, readonly ['textual']>;
              nullable: boolean;
              many?: never;
            }>
          | CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
      ): Expression<{ codecId: 'pg/text@1'; nullable: true }>;
    };
  };
  /** `gen_salt(type, iterationCount)`: a new random salt for `pgcryptoCrypt`. */
  readonly pgcryptoGenSalt: {
    readonly impl: {
      (
        type: CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
        iterationCount?: CodecExpression<'pg/int4@1', false, CT>,
      ): Expression<{ codecId: 'pg/text@1'; nullable: false }>;
      (
        type:
          | Expression<{
              codecId: CodecIdsWithTrait<CT, readonly ['textual']>;
              nullable: boolean;
              many?: never;
            }>
          | CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
        iterationCount?: CodecExpression<'pg/int4@1', false, CT>,
      ): Expression<{ codecId: 'pg/text@1'; nullable: true }>;
    };
  };
  /** `pgp_sym_encrypt(data, passphrase, options)`: the text encrypted as a PGP message. */
  readonly pgcryptoPgpSymEncrypt: {
    readonly self: { readonly traits: readonly ['textual'] };
    readonly impl: {
      (
        data: CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
        passphrase: CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
        options?: CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
      ): Expression<{ codecId: 'pg/bytea@1'; nullable: false }>;
      (
        data:
          | Expression<{
              codecId: CodecIdsWithTrait<CT, readonly ['textual']>;
              nullable: boolean;
              many?: never;
            }>
          | CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
        passphrase:
          | Expression<{
              codecId: CodecIdsWithTrait<CT, readonly ['textual']>;
              nullable: boolean;
              many?: never;
            }>
          | CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
        options?:
          | Expression<{
              codecId: CodecIdsWithTrait<CT, readonly ['textual']>;
              nullable: boolean;
              many?: never;
            }>
          | CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
      ): Expression<{ codecId: 'pg/bytea@1'; nullable: true }>;
    };
  };
  /** `pgp_sym_decrypt(message, passphrase, options)`: the text of a PGP message. */
  readonly pgcryptoPgpSymDecrypt: {
    readonly self: { readonly codecId: 'pg/bytea@1' };
    readonly impl: {
      (
        message: CodecExpression<'pg/bytea@1', false, CT>,
        passphrase: CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
        options?: CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
      ): Expression<{ codecId: 'pg/text@1'; nullable: false }>;
      (
        message:
          | Expression<{
              codecId: 'pg/bytea@1';
              nullable: boolean;
              many?: never;
            }>
          | CodecExpression<'pg/bytea@1', false, CT>,
        passphrase:
          | Expression<{
              codecId: CodecIdsWithTrait<CT, readonly ['textual']>;
              nullable: boolean;
              many?: never;
            }>
          | CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
        options?:
          | Expression<{
              codecId: CodecIdsWithTrait<CT, readonly ['textual']>;
              nullable: boolean;
              many?: never;
            }>
          | CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
      ): Expression<{ codecId: 'pg/text@1'; nullable: true }>;
    };
  };
  /** `gen_random_bytes(count)`: from 1 to 1024 random bytes. */
  readonly pgcryptoGenRandomBytes: {
    readonly impl: (
      count: CodecExpression<'pg/int4@1', false, CT>,
    ) => Expression<{ codecId: 'pg/bytea@1'; nullable: false }>;
  };
};

/** {@link QueryOperationTypes} as a function of the contract's codec types, for a contract written in TypeScript. */
export interface QueryOperationTypesForCodecs extends QueryOperationTypesFunction {
  readonly queryOperationTypes: QueryOperationTypes<this['codecTypes']>;
}
