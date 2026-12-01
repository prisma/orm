export type Simplify<T> = { [K in keyof T]: T[K] } & {};

export type UnionToIntersection<U> = (U extends unknown ? (k: U) => void : never) extends (
  k: infer I,
) => void
  ? I
  : never;

/**
 * A value of an open set that a later 8.x release adds. At run time it is a string, the new value's own name.
 * It is no value a release has, so code cannot write it, and narrowing on the named values leaves it to the
 * `default` branch.
 */
declare enum FutureCase {
  Value = 'a value a later 8.x release adds',
}

export type { FutureCase };

/**
 * A set of values that a later 8.x release may add to, so a `switch` over it needs a `default` branch.
 *
 * `NonExhaustive<'a' | 'b'>` is a union of strings. `NonExhaustive<A | B, 'kind'>` is a union of objects
 * told apart by `kind`, with one more member whose `kind` is a {@link FutureCase}. That member has the
 * properties every member has, or only those `Shared` names (`never` for none), when a later member may lack the rest.
 */
export type NonExhaustive<U, K extends keyof U = never, Shared extends keyof U = keyof U> = [
  K,
] extends [never]
  ? U | (string & {})
  : U | FutureMember<U, K, Shared>;

type FutureMember<U, K extends keyof U, Shared extends keyof U> = Omit<Pick<U, Shared>, K> & {
  readonly [P in K]: FutureCase;
} extends infer Member
  ? { [P in keyof Member]: Member[P] }
  : never;
