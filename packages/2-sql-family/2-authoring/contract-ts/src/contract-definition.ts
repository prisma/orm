import type {
  ColumnDefault,
  ContractDiscriminator,
  ControlPolicy,
  CrossReference,
  ExecutionMutationDefaultPhases,
} from '@internal/contract/types';
import type { ForeignKeyDefaultsState } from '@internal/contract-authoring';
import type { AuthoringWarning } from '@internal/framework-components/authoring';
import type { ColumnTypeDescriptor } from '@internal/framework-components/codec';
import type { ExtensionPackRef, TargetPackRef } from '@internal/framework-components/components';
import type { AuthoredIndexMethod, IndexColumn } from '@internal/sql-contract/index-naming';
import type {
  AuthoredStorageTypeInstance,
  ReferentialAction,
  SqlNamespaceBase,
  SqlNamespaceInput,
  ViewControlPolicy,
  ViewUniqueKey,
} from '@internal/sql-contract/types';
import type { EnumTypeHandle } from './enum-type';

export type { ExecutionMutationDefaultPhases };

/**
 * Namespace-scoped pack-entity attachments, the internal build IR carrying
 * the lowered `entities` handle list: namespace id → entity kind (the
 * discriminator the target/extension pack registered its
 * `AuthoringContributions.entityTypes` descriptor under, e.g. `native_enum`)
 * → entity name → the lowered entity instance. Generic on purpose — neither
 * the framework nor `contract-ts` names a specific entity kind here; the
 * shape mirrors `SqlNamespaceInput.entries` (`entries.<kind>[name]`), just
 * namespace-nested so an attachment can target any declared namespace
 * (default or named), not only the contract's default namespace. Produced by
 * the generic entity-handle walk in `buildContractDefinition`; never an
 * author-facing input.
 */
export type AttachedEntities = Readonly<
  Record<string, Readonly<Record<string, Readonly<Record<string, unknown>>>>>
>;

/**
 * A literal default as an authoring surface builds it: a value of the column codec's input type, which the contract build encodes through that codec into a {@link ColumnDefault}. Only the codec knows the type, so it is `unknown` until encoded.
 */
export type AuthoredColumnDefaultLiteralValue = unknown;

export type AuthoredColumnDefault =
  | ColumnDefault
  | {
      readonly kind: 'literal';
      readonly value: AuthoredColumnDefaultLiteralValue;
      /**
       * Whether the value is already in the form the contract stores. A text contract source
       * reads a written default into the stored form itself, through the column's data type and
       * its casts, so the build stores it as it stands; a TypeScript `.default(value)` hands over an
       * application value, which the column's codec encodes. ADR 254.
       */
      readonly inStoredForm?: boolean;
    };

/** The type of a scalar: a codec and its type parameters, the domain's `ScalarFieldType` without its kind. */
export type ScalarTypeDescriptor = Pick<ColumnTypeDescriptor, 'codecId' | 'typeParams'>;

/**
 * The column-free part of a scalar field. A value-object member is exactly this; a model field ({@link FieldNode}) adds its column.
 */
export interface ScalarMemberNode {
  readonly fieldName: string;
  readonly descriptor: ScalarTypeDescriptor;
  readonly nullable: boolean;
  readonly many?: boolean;
  readonly elementNullable?: boolean;
  /** Present when the field is typed by an enum. */
  readonly enumTypeHandle?: EnumTypeHandle;
}

/**
 * A column as storage describes it, with no field. A model field ({@link FieldNode}) is a column node that is also a scalar member; a table node ({@link TableNode}) holds column nodes for columns no field maps.
 */
export interface ColumnNode {
  readonly columnName: string;
  readonly descriptor: ColumnTypeDescriptor;
  readonly nullable: boolean;
  readonly many?: boolean;
  readonly elementNullable?: boolean;
  readonly default?: AuthoredColumnDefault;
  /** Present when the column is typed by an `enumType()` enum, which gives it the enum's storage value set and a membership check. */
  readonly enumTypeHandle?: EnumTypeHandle;
}

/** A scalar model field: a scalar member with its column, and the defaults the runtime fills. */
export interface FieldNode extends ScalarMemberNode, ColumnNode {
  readonly descriptor: ColumnTypeDescriptor;
  readonly executionDefaults?: ExecutionMutationDefaultPhases;
}

export interface PrimaryKeyNode {
  readonly columns: readonly string[];
  readonly name?: string;
}

export interface UniqueConstraintNode {
  readonly columns: readonly string[];
  readonly name?: string;
}

/** A definition-tree index's element structure — column tuple xor expression. */
export type IndexNodeElements =
  | {
      /** Column tuple. */
      readonly columns: readonly IndexColumn[];
      readonly expression?: never;
    }
  | {
      readonly columns?: never;
      /** Opaque SQL: the entire element list of CREATE INDEX — never parsed. */
      readonly expression: string;
    };

export type IndexNode = IndexNodeElements &
  AuthoredIndexMethod & {
    /** Opaque SQL: partial-index predicate (WHERE body, without the keyword). */
    readonly where: string | undefined;
    readonly unique: boolean | undefined;
    /** Exact physical name (`map:`) — adopted verbatim, no wire hash. */
    readonly map: string | undefined;
    /** Wire-name prefix (`name:`) — lowers to `<name>_<8hex>`. */
    readonly name: string | undefined;
  };

/**
 * A definition-tree check constraint: `map` adopts an exact physical name
 * verbatim, `name` is a wire-name prefix — exactly one is required (a check
 * has no column tuple to derive a default from, unlike an index).
 */
export type CheckNode = {
  readonly expression: string;
  readonly map: string | undefined;
  readonly name: string | undefined;
};

/** A foreign key's target named by the model that maps the target table. */
export interface ForeignKeyModelReference {
  readonly model: string;
  readonly table: string;
  readonly columns: readonly string[];
  /**
   * Namespace coordinate of the referenced table. When omitted the
   * assembler resolves the coordinate from the referenced model node's
   * own `namespaceId`; the field exists so authoring paths that already
   * know the target namespace can stamp it explicitly.
   */
  readonly namespaceId?: string;
  /**
   * Contract-space identity of the referenced table. When present, the
   * table lives in a different contract space (identified by this value)
   * rather than the current contract. Absent for local FKs.
   */
  readonly spaceId?: string;
}

/** A foreign key's target named by its table, which a model or a table node of this contract declares. Without `namespaceId`, or with an empty one, the table is in the default namespace. */
export interface ForeignKeyTableReference {
  readonly model?: never;
  readonly table: string;
  readonly columns: readonly string[];
  readonly namespaceId?: string;
  readonly spaceId?: never;
}

export interface ForeignKeyNode {
  readonly columns: readonly string[];
  readonly references: ForeignKeyModelReference | ForeignKeyTableReference;
  readonly name?: string;
  readonly onDelete?: ReferentialAction;
  readonly onUpdate?: ReferentialAction;
  readonly constraint?: boolean;
  /** `true` for a derived backing index, `false` for none, or the name of an index, unique constraint or primary key of the same table that backs the foreign key. */
  readonly index?: boolean | string;
}

export interface RelationNode {
  readonly fieldName: string;
  readonly toModel: string;
  /**
   * Physical table or view of the related model. Undefined only for a cross-space
   * relation whose handle carries no static table name.
   */
  readonly toTable: string | undefined;
  /**
   * Namespace coordinate of the related model. When omitted the assembler
   * resolves the coordinate from the referenced model node's own
   * `namespaceId`; the field exists so authoring paths that already know the
   * target namespace can stamp it explicitly — required to disambiguate a
   * relation to a model whose bare name also exists in another namespace.
   */
  readonly toNamespaceId?: string;
  readonly cardinality: '1:1' | '1:N' | 'N:1' | 'N:M';
  /**
   * Whether the related row may be absent, as stated by the schema. Present on
   * every `'1:1'` and `'N:1'` relation; absent on `'1:N'` and `'N:M'`.
   */
  readonly nullable?: boolean;
  /**
   * Contract-space identity of the related model. When present, the
   * related model lives in a different contract space. Absent for local
   * (same-space) relations.
   */
  readonly spaceId?: string;
  /**
   * Namespace coordinate of the related model in the foreign space.
   * Only set when `spaceId` is present.
   */
  readonly namespaceId?: string;
  readonly on: {
    readonly parentTable: string;
    readonly parentColumns: readonly string[];
    readonly childTable: string | undefined;
    readonly childColumns: readonly string[];
  };
  readonly through?: {
    readonly table: string;
    /**
     * Namespace the junction table lives in. Set from the junction model's
     * declared namespace at lowering time; junction table names are unique per
     * namespace, not globally, so this disambiguates a junction whose bare table
     * name also exists in another namespace. Omitted for a junction in the
     * default namespace (resolved to the target's default at build time).
     */
    readonly namespaceId?: string;
    readonly parentColumns: readonly string[];
    readonly childColumns: readonly string[];
    /**
     * The columns of the related model that `childColumns` refer to, in the same order. Omitted for a table, they are its primary key, or its first unique constraint. A view needs them unless it has exactly one unique key, on one column.
     */
    readonly targetColumns?: readonly string[];
  };
}

/**
 * The column-free part of a field typed by a value object. A value-object member is exactly this; a model field ({@link ValueObjectFieldNode}) adds its column.
 */
export interface ValueObjectMemberNode {
  readonly fieldName: string;
  readonly valueObjectName: string;
  readonly nullable: boolean;
  readonly many?: boolean;
  readonly elementNullable?: boolean;
}

/**
 * A model field typed by a value object. It is stored in one column of the storage type the target declares for value objects, carried in `descriptor`; a list of value objects is stored in that one column too.
 */
export interface ValueObjectFieldNode
  extends ValueObjectMemberNode,
    Pick<ColumnNode, 'columnName' | 'descriptor' | 'default'> {
  readonly executionDefaults?: ExecutionMutationDefaultPhases;
}

export interface ValueObjectNode {
  readonly name: string;
  readonly fields: readonly (ScalarMemberNode | ValueObjectMemberNode)[];
}

/**
 * Whether a field is stored in a list column. A list of scalars is; a list of value objects is not, because it is stored in one column whose value is the whole list, as one JSON array.
 */
export function storedAsListColumn(field: {
  readonly list: boolean;
  readonly typedByValueObject: boolean;
}): boolean {
  return field.list && !field.typedByValueObject;
}

/** Whether a field or member is typed by a value object. */
export function isValueObjectMember(
  field: ScalarMemberNode | ValueObjectMemberNode,
): field is ValueObjectMemberNode {
  return 'valueObjectName' in field;
}

/** What a table declares besides its columns. A model states these for its table, and so does a table node for a table no model maps. */
export interface TableProperties {
  readonly id?: PrimaryKeyNode;
  readonly uniques?: readonly UniqueConstraintNode[];
  readonly indexes?: readonly IndexNode[];
  readonly checks?: readonly CheckNode[];
  readonly foreignKeys?: readonly ForeignKeyNode[];
  readonly control?: ControlPolicy;
}

export interface ModelNode extends TableProperties {
  readonly modelName: string;
  readonly tableName: string;
  /**
   * Resolved namespace coordinate for this model — the key into the
   * parent contract's `SqlStorage.namespaces` map. Omitting the field
   * (or setting it to the framework's `UNBOUND_NAMESPACE_ID` sentinel)
   * selects the late-bound slot, which renders as unqualified DDL.
   *
   * Populated by per-target PSL interpreters from the resolved
   * `namespace { … }` AST bucket; the TS builder also sets it from the
   * per-model `namespace` field once that authoring surface lands.
   */
  readonly namespaceId?: string;
  readonly fields: readonly (FieldNode | ValueObjectFieldNode)[];
  readonly relations?: readonly RelationNode[];
  /**
   * Single-table-inheritance variants share their base model's storage table:
   * the variant's columns are materialised onto the base `ModelNode`, and this
   * model contributes a domain model but no storage table of its own. When set,
   * the assembler builds the domain model but skips creating a (shadow) storage
   * table and a root for this model — the base owns both.
   */
  readonly sharesBaseTable?: boolean;
  /** The field that names a row's variant, on a model that has variants. Its value set is written into storage before the storage hash (ADR 309). */
  readonly discriminator?: ContractDiscriminator;
  /** The variants of this model, keyed by the discriminator value as the column stores it. */
  readonly variants?: Readonly<Record<string, CrossReference>>;
  /** The model this one is a variant of. A variant with a table of its own declares the base's primary key columns as its primary key, and a foreign key on them to the base's table. */
  readonly base?: CrossReference;
}

/** A scalar field of a model read from a view. A view is not written, so the field has no default. */
export type ViewFieldNode = Pick<
  FieldNode,
  | 'fieldName'
  | 'columnName'
  | 'descriptor'
  | 'nullable'
  | 'many'
  | 'elementNullable'
  | 'enumTypeHandle'
>;

/** A field of a model read from a view, typed by a value object. A view is not written, so the field has no default. */
export type ViewValueObjectFieldNode = Pick<
  ValueObjectFieldNode,
  | 'fieldName'
  | 'columnName'
  | 'descriptor'
  | 'nullable'
  | 'many'
  | 'elementNullable'
  | 'valueObjectName'
>;

/**
 * A model read from a view that someone else creates, plain or materialized. It states nothing Prisma would create, enforce or write.
 */
export interface ViewModelNode {
  readonly modelName: string;
  readonly viewName: string;
  /** Namespace coordinate of the view. Omitted or empty means the target's default namespace. */
  readonly namespaceId?: string;
  readonly fields: readonly (ViewFieldNode | ViewValueObjectFieldNode)[];
  /** The columns the author says identify a row. The database does not enforce it. */
  readonly uniqueKeys?: readonly ViewUniqueKey[];
  /** A relation with a view on either side has no foreign key. */
  readonly relations?: readonly RelationNode[];
  /** `external` when omitted. The contract's default policy does not apply to a view. */
  readonly control?: ViewControlPolicy;
}

/**
 * A table's storage declared without a model. Naming a table a model maps adds columns to it and nothing else; naming any other table declares the whole table.
 */
export interface TableNode extends TableProperties {
  /** Namespace coordinate of the table. Omitted or empty means the target's default namespace. */
  readonly namespaceId?: string;
  readonly tableName: string;
  readonly columns: readonly ColumnNode[];
}

export interface ContractDefinition {
  readonly target: TargetPackRef<'sql', string>;
  readonly defaultControlPolicy?: ControlPolicy;
  readonly extensions?: Record<string, ExtensionPackRef<'sql', string>>;
  /** The capabilities the contract requires: the author's list, and nothing a component provides. */
  readonly requiredCapabilities?: readonly string[];
  /**
   * Test-fixture escape hatch: pins the emitted `storage.storageHash`
   * instead of computing it from content. A pinned hash is not
   * content-derived, so snapshot content verification
   * (`MIGRATION.CONTRACT_SNAPSHOT_CONTENT_MISMATCH`) rejects any migration
   * snapshot addressed by it — never set this in a real project.
   */
  readonly storageHash?: string;
  readonly foreignKeyDefaults?: ForeignKeyDefaultsState;
  readonly databaseTypes?: Record<string, AuthoredStorageTypeInstance>;
  /**
   * Declared namespace coordinates for this contract — populates
   * `SqlStorage.namespaces` together with `createNamespace`.
   */
  readonly namespaces?: readonly string[];
  /**
   * Authoring warnings collected by the definition producer before the
   * build runs (the PSL interpreter's entity factories run ahead of
   * `buildSqlContractFromDefinition`); seeds the build's single per-build
   * flush. Required key: a producer with nothing collected states
   * `undefined` explicitly.
   */
  readonly warnings: readonly AuthoringWarning[] | undefined;
  /** Target-supplied factory that materialises a `SqlNamespaceBase` concretion for a declared namespace coordinate. */
  readonly createNamespace: (input: SqlNamespaceInput) => SqlNamespaceBase;
  readonly models: readonly ModelNode[];
  /** Models read from a view. */
  readonly viewModels?: readonly ViewModelNode[];
  /** Storage no model maps: columns added to a model's table, and tables with no model. */
  readonly tables?: readonly TableNode[];
  readonly valueObjects?: readonly ValueObjectNode[];
  /**
   * Domain enum handles authored via `enumType()`. Each entry lowers to a
   * domain `enum` entry and a storage `valueSet` entry in the contract's
   * default namespace.
   */
  readonly enums?: Record<string, EnumTypeHandle>;
  /**
   * Pack-entity attachments lowered from the `entities` handle list, keyed by
   * namespace then entity kind then name. Each entity lands in
   * `storage.namespaces[ns].entries.<kind>`; when the registered entity-type
   * descriptor's factory output implements the
   * `SqlValueSetDerivingEntityTypeOutput.deriveValueSet` hook, the derived
   * value-set also folds into `entries.valueSet`, mirroring how `enums` flows
   * there. Internal build IR — populated by `buildContractDefinition`, not an
   * author input.
   */
  readonly attachedEntities?: AttachedEntities;
}
