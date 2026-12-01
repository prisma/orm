import type { Expand, ScopeField } from './scope';

type ResolveArray<T, F extends ScopeField> = (F['elementNullable'] extends false ? T : T | null)[];

type ResolveCardinality<T, F extends ScopeField> = F extends {
  readonly many: infer Many extends boolean;
}
  ? true extends Many
    ? false extends Many
      ? T | ResolveArray<T, F>
      : ResolveArray<T, F>
    : T
  : T;

type ResolveField<
  F extends ScopeField,
  CodecTypes extends Record<string, { readonly output: unknown }>,
> = F['codecId'] extends keyof CodecTypes
  ? ApplyNullable<ResolveCardinality<CodecTypes[F['codecId']]['output'], F>, F>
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
