import type {
  AnyRelationBuilder,
  FieldStateOf,
  ModelAttributesSpec,
  RelationStateOf,
  ScalarFieldBuilder,
  SqlStageSpec,
} from './contract-dsl';
import type { AllowedOnView } from './view-allowed';

type SourceNamedBy<SqlSpec> = SqlSpec extends { readonly view: infer View }
  ? [View] extends [undefined]
    ? 'table'
    : [View] extends [string]
      ? 'view'
      : 'unknown'
  : 'table';

/**
 * What the type of a model's `.sql()` stage says the model is read from. A stage typed `any`, or only as a stage in general, stands for a table, as it did before views. A union when the stage is one of several.
 */
export type SourceKindOfSql<SqlSpec> = [SqlSpec] extends [never]
  ? 'table'
  : 0 extends 1 & SqlSpec
    ? 'table'
    : SourceNamedBy<SqlSpec>;

type RefusedInSql = {
  readonly table: 'Error: a model is stored in a table or read from a view. Give .sql() either `table` or `view`';
  readonly indexes: 'Error: a model read from a view has no `indexes` in .sql(). Prisma creates nothing for a view';
  readonly checks: 'Error: a model read from a view has no `checks` in .sql(). Prisma creates nothing for a view';
  readonly foreignKeys: 'Error: a model read from a view has no `foreignKeys` in .sql(). A relation needs none';
};

// An optional property may be absent, which the build then finds out.
type IsStated<Spec, Key extends keyof Spec> =
  Record<never, never> extends Pick<Spec, Key>
    ? false
    : [Spec[Key]] extends [undefined]
      ? false
      : true;

type SqlRefusals<SqlSpec> = {
  readonly [Key in keyof SqlSpec]-?: IsStated<SqlSpec, Key> extends false
    ? never
    : Key extends AllowedOnView<'sql'>
      ? Key extends 'control'
        ? [SqlSpec[Key]] extends ['external' | 'observed' | undefined]
          ? never
          : "Error: the `control` of a view is 'external' or 'observed'. Prisma never creates or changes a view"
        : never
      : Key extends keyof RefusedInSql
        ? RefusedInSql[Key]
        : `Error: .sql() takes no \`${Key & string}\` for a view`;
}[keyof SqlSpec];

// The literal name a unique key has. TypeScript may type a key without a name as one whose name is some string.
type LiteralNameOf<Unique> = Unique extends { readonly name?: infer Name }
  ? string extends Name
    ? never
    : Extract<Name, string>
  : never;

type HasLiteralName<Unique> = [LiteralNameOf<Unique>] extends [never] ? false : true;

type FieldRefusal<Name extends string, State> = State extends { readonly id: object }
  ? `Error: the field "${Name}" has .id(), and a view has no primary key. If it identifies a row, write .unique()`
  : HasLiteralName<State extends { readonly unique: infer Unique } ? Unique : never> extends true
    ? `Error: the field "${Name}" gives its unique key a name. Write .unique() without one, because a view has no constraints`
    : State extends { readonly __defaultPresence?: infer Presence }
      ? [Extract<Presence, { readonly column: true }>] extends [never]
        ? [Extract<Presence, { readonly onCreate: true } | { readonly onUpdate: true }>] extends [
            never,
          ]
          ? never
          : `Error: Prisma generates values for the field "${Name}", and a view is never written. Give the field its type alone`
        : `Error: the field "${Name}" has .default(), and a view is never written. Remove it`
      : never;

type FieldRefusals<Fields extends Record<string, ScalarFieldBuilder>> = {
  readonly [Name in keyof Fields & string]: FieldRefusal<Name, FieldStateOf<Fields[Name]>>;
}[keyof Fields & string];

type AttributeRefusals<AttributesSpec> =
  | {
      readonly [Key in keyof AttributesSpec]-?: IsStated<AttributesSpec, Key> extends false
        ? never
        : Key extends AllowedOnView<'attributes'>
          ? never
          : Key extends 'id'
            ? 'Error: .attributes() has an `id`, and a view has no primary key. If the fields identify a row, write them in `uniques`'
            : `Error: .attributes() takes no \`${Key & string}\` for a view`;
    }[keyof AttributesSpec]
  | (AttributesSpec extends { readonly uniques: readonly (infer Unique)[] }
      ? HasLiteralName<Unique> extends true
        ? 'Error: .attributes() gives a unique key a name. Write constraints.unique([...]) without one, because a view has no constraints'
        : never
      : never);

type RelationSqlRefusals<Name extends string, Spec> = {
  readonly [Key in keyof Spec]-?: IsStated<Spec, Key> extends false
    ? never
    : Key extends AllowedOnView<'relationSql'>
      ? never
      : Key extends 'fk'
        ? `Error: the relation "${Name}" has a foreign key, which a view can't have. Remove .sql({ fk }) and keep the relation`
        : `Error: .sql() of the relation "${Name}" takes no \`${Key & string}\` for a view`;
}[keyof Spec];

type RelationRefusals<Relations extends Record<string, AnyRelationBuilder>> = {
  readonly [Name in keyof Relations & string]: RelationStateOf<Relations[Name]> extends {
    readonly sql?: infer Spec;
  }
    ? RelationSqlRefusals<Name, Extract<Spec, object>>
    : never;
}[keyof Relations & string];

type UndefinedWhenNever<Refusals> = [Refusals] extends [never] ? undefined : Refusals;

/**
 * What a model read from a view states and may not, as messages that `defineContract` prints because it needs `undefined` here. It is computed from the whole model, so the order of `.sql()`, `.attributes()` and `.relations()` doesn't matter. The build refuses the same, and what the types can't know.
 */
export type ViewRefusals<
  Fields extends Record<string, ScalarFieldBuilder>,
  Relations extends Record<string, AnyRelationBuilder>,
  AttributesSpec extends ModelAttributesSpec | undefined,
  SqlSpec extends SqlStageSpec | undefined,
> = [SourceKindOfSql<SqlSpec>] extends ['table']
  ? undefined
  : [SourceKindOfSql<SqlSpec>] extends ['view']
    ? UndefinedWhenNever<
        | SqlRefusals<SqlSpec>
        | FieldRefusals<Fields>
        | AttributeRefusals<AttributesSpec>
        | RelationRefusals<Relations>
      >
    : 'Error: TypeScript must know whether the model is read from a view. Give `view` a string, and write two models instead of one whose .sql() differs';
