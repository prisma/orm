import type { JsonValue } from '@internal/contract/types';
import type { TargetPackRef } from '@internal/framework-components/components';
import type { SqlNamespaceBase, SqlNamespaceInput } from '@internal/sql-contract/types';
import type { Prisma7ExtensionPack, Prisma7TypeMap } from './native-types';

export interface Prisma7ColumnType {
  readonly codecId: string;
  /** The id of the data type the column's codec represents. */
  readonly dataType: string;
  readonly typeParams?: Readonly<Record<string, unknown>> | undefined;
}

/** How a literal `@default` is read for a column whose codec does not take the value as written. */
export type Prisma7LiteralDefaultForm =
  /** A string holding JSON text, parsed. */
  | { readonly kind: 'json' }
  /** A string, read as the body of the column type's tag, as `` tag`body` `` reads in the current schema language. */
  | {
      readonly kind: 'tag';
      readonly tag: string;
      /** The tag's body for the text Prisma 7 writes, which keeps what the value means on the column; `undefined` when the text is not a value Prisma 7 writes for the column. */
      readonly body: (text: string) => string | undefined;
      /** For text with more fraction digits than the column holds: the digits it holds and the text of the value the database stores instead. */
      readonly finerThanColumn?: (text: string) => Prisma7FinerThanColumn | undefined;
    };

/** A written value finer than its column: how many fraction digits the column holds and what the database stores instead. */
export interface Prisma7FinerThanColumn {
  readonly heldDigits: number;
  readonly stored: string;
}

/** How the target reads the datasource `extensions` list. */
export interface Prisma7DatabaseExtensions {
  /** The generator preview feature without which Prisma 7 refuses the list. */
  readonly previewFeature: string;
  /** The entity kind the target registers for a database extension. */
  readonly entityKind: string;
  /** For each extension whose column types an extension pack provides, that pack; a `@db.*` type the extension provides is read through it. */
  readonly packs: Readonly<Record<string, Prisma7ExtensionPack>>;
}

/** What the SQL text of `ops: raw("...")` names, as the database reads it: a class, by its name in the catalog; a class with its schema in front; a class with parameters, such as `gist_trgm_ops(siglen=32)`; or no class. `unqualified` is the text of the name alone, without schema and parameters. */
export type Prisma7RawOperatorClass =
  | { readonly kind: 'class'; readonly name: string }
  | { readonly kind: 'schemaQualified'; readonly unqualified: string }
  | { readonly kind: 'parameterized'; readonly unqualified: string }
  | { readonly kind: 'notAClass' };

/** How the target reads `ops` on an index field. */
export interface Prisma7OperatorClasses {
  /** Prisma 7's named operator classes, such as `JsonbPathOps`, to the names in the database's catalog. */
  readonly named: Readonly<Record<string, string>>;
  readonly raw: (sql: string) => Prisma7RawOperatorClass;
}

/** A value a Prisma 7 index `where` compares a field with. */
export type Prisma7IndexValue =
  | { readonly kind: 'boolean'; readonly value: boolean }
  /** `value` is the number as the schema writes it, not normalised: `007` stays `007`. */
  | { readonly kind: 'number'; readonly value: string }
  | { readonly kind: 'string'; readonly value: string }
  | { readonly kind: 'null' };

/** One field of the object a Prisma 7 index takes as `where`: its column compared with a value, or with `{ not: value }`. */
export interface Prisma7IndexComparison {
  readonly columnName: string;
  readonly column: Prisma7ColumnType;
  readonly list: boolean;
  /** The native enum type of the column; a member's `value` is its label in the database. */
  readonly nativeEnum:
    | {
        readonly namespaceId: string;
        readonly typeName: string;
        readonly members: readonly { readonly value: string }[];
      }
    | undefined;
  readonly not: boolean;
  readonly value: Prisma7IndexValue;
}

/** Everything a target supplies to the Prisma 7 interpreter. */
export interface Prisma7TargetBinding {
  readonly target: TargetPackRef<'sql', string>;
  readonly createNamespace: (input: SqlNamespaceInput) => SqlNamespaceBase;
  /** The datasource `provider` values the target reads; messages name the first. */
  readonly providers: readonly [string, ...string[]];
  /** What Prisma 7 creates for each scalar and `@db.*` type. */
  readonly typeMap: Prisma7TypeMap;
  /** The entity kind the target registers for a native enum, and the type constructor that references one. */
  readonly nativeEnum: {
    readonly entityKind: string;
    readonly typeConstructor: readonly string[];
  };
  readonly extensions: Prisma7DatabaseExtensions;
  /** Prisma 7 index `type` names to the target's index types. */
  readonly indexTypes: Readonly<Record<string, string>>;
  /** The target's index types, among those in `indexTypes`, whose columns the database can sort. When absent, no index type is ordered. An index without a `type` is always ordered. */
  readonly orderedIndexTypes?: readonly string[];
  /** When absent, `ops` on an index field is refused. */
  readonly operatorClasses?: Prisma7OperatorClasses;
  /** The text the database stores for an index predicate that joins these comparisons with `AND`, or `undefined` when the target cannot state it exactly. */
  readonly indexPredicate?: (comparisons: readonly Prisma7IndexComparison[]) => string | undefined;
  /** The longest identifier the database keeps, in bytes. Prisma 7 cuts the names it generates to fit. */
  readonly identifierMaxBytes: number;
  /** The names the target's migration planner gives a primary key or foreign key the contract leaves unnamed. */
  readonly defaultConstraintNames: {
    readonly primaryKey: (tableName: string) => string;
    readonly foreignKey: (tableName: string, columns: readonly string[]) => string;
  };
  /**
   * The relation field names `contract infer` gives a junction table whose
   * columns `A` and `B` reference `tableA` and `tableB`, so the junction model
   * reads as it will after the database is inferred.
   */
  readonly junctionRelationFieldNames: (
    tableA: string,
    tableB: string,
  ) => readonly [string, string];
  /** How a literal `@default` on the column is read; `undefined` when the codec takes the written value. */
  readonly literalDefaultForm: (column: Prisma7ColumnType) => Prisma7LiteralDefaultForm | undefined;
  /** The SQL expression of a default whose value the column's type holds but its codec cannot hold exactly, such as a timestamp with digits below a millisecond read as a JavaScript `Date`: `stored` is the value, or a list column's elements, as the type stores them. */
  readonly literalDefaultExpression: (stored: JsonValue, column: Prisma7ColumnType) => string;
}
