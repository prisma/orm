import type { Expand, ScopeField } from './scope';

type ResolveValue<F extends ScopeField, Output> = F extends { many: true }
  ? Array<
      | Output
      | (F extends { elementNullable: false }
          ? never
          : F extends { elementNullable: boolean }
            ? null
            : never)
    >
  : Output;

type ResolveField<
  F extends ScopeField,
  CodecTypes extends Record<string, { readonly output: unknown }>,
> = F['codecId'] extends keyof CodecTypes
  ? F['nullable'] extends true
    ? ResolveValue<F, CodecTypes[F['codecId']]['output']> | null
    : ResolveValue<F, CodecTypes[F['codecId']]['output']>
  : unknown;

type ApplyNullable<T, F extends ScopeField> = F['nullable'] extends true ? T | null : T;

export type ResolveRow<
  Row extends Record<string, ScopeField>,
  CodecTypes extends Record<string, { readonly output: unknown }>,
  PreResolved extends Record<string, unknown> = Record<string, never>,
> = Expand<{
  -readonly [K in keyof Row]: string extends keyof PreResolved
    ? ResolveField<Row[K], CodecTypes>
    : K extends keyof PreResolved
      ? ApplyNullable<NonNullable<PreResolved[K & keyof PreResolved]>, Row[K]>
      : ResolveField<Row[K], CodecTypes>;
}>;
