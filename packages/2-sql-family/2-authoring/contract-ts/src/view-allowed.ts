import type {
  BelongsToRelationSqlSpec,
  ModelAttributesSpec,
  ScalarFieldBuilder,
  SqlStageSpec,
  UniqueConstraint,
} from './contract-dsl';

/**
 * What a model read from a view may state in each part of the TypeScript builder. The types and the build read this list, and refuse what isn't in it. A property added to one of these parts doesn't compile until someone decides about it here. `describe-view.ts` has the list for every contract source.
 */
export const allowedOnView = {
  sql: {
    view: true,
    control: true,
    table: false,
    indexes: false,
    checks: false,
    foreignKeys: false,
  },
  field: {
    kind: true,
    descriptor: true,
    enumHandle: true,
    nullable: true,
    columnName: true,
    many: true,
    unique: true,
    id: false,
    default: false,
    generatorCalls: false,
  },
  attributes: { uniques: true, id: false },
  uniqueKey: { kind: true, fields: true, name: false },
  relationSql: { fk: false },
} as const satisfies {
  readonly sql: Readonly<Record<keyof SqlStageSpec, boolean>>;
  readonly field: Readonly<Record<keyof ReturnType<ScalarFieldBuilder['build']>, boolean>>;
  readonly attributes: Readonly<Record<keyof ModelAttributesSpec, boolean>>;
  readonly uniqueKey: Readonly<Record<keyof UniqueConstraint, boolean>>;
  readonly relationSql: Readonly<Record<keyof BelongsToRelationSqlSpec, boolean>>;
};

type Parts = typeof allowedOnView;

/** The properties of a part that a view may state. */
export type AllowedOnView<Part extends keyof Parts> = {
  [Property in keyof Parts[Part]]: Parts[Part][Property] extends true ? Property : never;
}[keyof Parts[Part]];

/** The first property of a part that is stated and not allowed. */
export function refusedOnView(part: keyof Parts, stated: object | undefined): string | undefined {
  const allowed: Readonly<Record<string, boolean>> = allowedOnView[part];
  return Object.entries(stated ?? {}).find(
    ([property, value]) =>
      value !== undefined && !(Object.hasOwn(allowed, property) && allowed[property] === true),
  )?.[0];
}
