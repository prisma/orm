import { ContractFieldTypeSchema, ContractValueObjectFieldSchema } from '@internal/contract/types';
import { DATA_TYPE_ID_PATTERN } from '@internal/framework-components/codec';
import { type Type, type } from 'arktype';
import type { ForeignKeyIndex, ForeignKeyInput, ReferentialAction } from './foreign-key';
import type { ForeignKeyReferenceInput } from './foreign-key-reference';
import type { PrimaryKeyInput } from './primary-key';
import type { UniqueConstraintInput } from './unique-constraint';

type ColumnDefaultLiteral = {
  readonly kind: 'literal';
  readonly value: string | number | boolean | Record<string, unknown> | unknown[] | null;
};
type ColumnDefaultFunction = { readonly kind: 'function'; readonly expression: string };

const literalKindSchema = type("'literal'");
const functionKindSchema = type("'function'");
const ControlPolicySchema = type("'managed' | 'tolerated' | 'external' | 'observed'");

export const ColumnDefaultLiteralSchema = type
  .declare<ColumnDefaultLiteral>()
  .type({
    kind: literalKindSchema,
    value: 'string | number | boolean | null | unknown[] | Record<string, unknown>',
  })
  .onUndeclaredKey('reject');

export const ColumnDefaultFunctionSchema = type
  .declare<ColumnDefaultFunction>()
  .type({
    kind: functionKindSchema,
    expression: 'string',
  })
  .onUndeclaredKey('reject');

export const ColumnDefaultSchema = ColumnDefaultLiteralSchema.or(ColumnDefaultFunctionSchema);

const StorageValueSetRefSchema = type({
  '+': 'reject',
  plane: "'storage'",
  namespaceId: 'string',
  entityKind: "'valueSet'",
  entityName: 'string',
  'spaceId?': 'string',
});

/**
 * The framework's value object schema, without what SQL does not store: no member is a union or a dictionary, since the derived check cannot enforce them.
 */
export const SqlStorageValueObjectSchema = type({
  '+': 'reject',
  fields: type({
    '[string]': ContractValueObjectFieldSchema.omit('dict')
      .merge({ type: ContractFieldTypeSchema.exclude({ kind: "'union'" }) })
      .onUndeclaredKey('reject'),
  }),
});

const StorageColumnSchema = type({
  '+': 'reject',
  dataType: DATA_TYPE_ID_PATTERN,
  codecId: 'string',
  nullable: 'boolean',
  'many?': type('false').or({ '+': 'reject', elementNullable: 'boolean' }),
  'typeParams?': 'Record<string, unknown>',
  'default?': ColumnDefaultSchema,
  'control?': ControlPolicySchema,
  'valueSet?': StorageValueSetRefSchema,
});

const StorageViewColumnSchema = type({
  '+': 'reject',
  dataType: DATA_TYPE_ID_PATTERN,
  codecId: 'string',
  nullable: 'boolean',
  'many?': type('false').or({ '+': 'reject', elementNullable: 'boolean' }),
  'typeParams?': 'Record<string, unknown>',
  'valueSet?': StorageValueSetRefSchema,
});

export const StorageViewSchema = type({
  '+': 'reject',
  columns: type({ '[string]': StorageViewColumnSchema }),
  'uniqueKeys?': type({
    '+': 'reject',
    columns: type.string.array().atLeastLength(1).readonly(),
  })
    .array()
    .readonly(),
  control: "'external' | 'observed'",
});

/**
 * Storage value-set entry under `storage.namespaces[id].entries.valueSet[name]`.
 * Carries a `kind: 'valueSet'` discriminator (enumerable, survives JSON) and an
 * ordered `values` array of codec-encoded permitted values.
 */
export const StorageValueSetSchema = type({
  '+': 'reject',
  kind: "'valueSet'",
  values: type('string | number | boolean | null | unknown[] | Record<string, unknown>')
    .array()
    .readonly(),
});

const PrimaryKeySchema = type
  .declare<PrimaryKeyInput>()
  .type({
    columns: type.string.array().readonly(),
    'name?': 'string',
  })
  .onUndeclaredKey('reject');

const UniqueConstraintSchema = type
  .declare<UniqueConstraintInput>()
  .type({
    columns: type.string.array().readonly(),
    'name?': 'string',
  })
  .onUndeclaredKey('reject');

const IndexColumnDirectionSchema = type("'asc' | 'desc'");
const IndexColumnNullsSchema = type("'first' | 'last'");

const IndexColumnSchema = type('string')
  .or({
    '+': 'reject',
    name: 'string',
    direction: IndexColumnDirectionSchema,
    'nulls?': IndexColumnNullsSchema,
  })
  .or({
    '+': 'reject',
    name: 'string',
    'direction?': IndexColumnDirectionSchema,
    nulls: IndexColumnNullsSchema,
  });

export const IndexSchema = type({
  '+': 'reject',
  name: 'string',
  'prefix?': 'string',
  'columns?': IndexColumnSchema.array().readonly(),
  'expression?': 'string',
  'where?': 'string',
  unique: 'boolean',
  'type?': 'string',
  'options?': 'Record<string, unknown>',
});

export const ForeignKeyReferenceSchema = type({
  '+': 'reject',
  namespaceId: 'string',
  tableName: 'string',
  columns: type.string.array().readonly(),
  'spaceId?': 'string',
}) satisfies Type<ForeignKeyReferenceInput>;

export const ForeignKeySourceSchema = type({
  '+': 'reject',
  namespaceId: 'string',
  tableName: 'string',
  columns: type.string.array().readonly(),
}) satisfies Type<ForeignKeyReferenceInput>;

export const ReferentialActionSchema = type
  .declare<ReferentialAction>()
  .type("'noAction' | 'restrict' | 'cascade' | 'setNull' | 'setDefault'");

export const ForeignKeyIndexSchema = type
  .declare<ForeignKeyIndex>()
  .type(
    type({ '+': 'reject', name: 'string' })
      .or({ '+': 'reject', primaryKey: 'true' })
      .or({ '+': 'reject', unique: type.string.array().readonly() }),
  );

export const ForeignKeySchema = type
  .declare<ForeignKeyInput>()
  .type({
    source: ForeignKeySourceSchema,
    target: ForeignKeyReferenceSchema,
    'name?': 'string',
    'onDelete?': ReferentialActionSchema,
    'onUpdate?': ReferentialActionSchema,
    'index?': ForeignKeyIndexSchema.or('boolean'),
  })
  .onUndeclaredKey('reject');

export const CheckConstraintSchema = type({
  '+': 'reject',
  name: 'string',
  'prefix?': 'string',
  expression: 'string',
});

export const StorageTableSchema = type({
  '+': 'reject',
  columns: type({ '[string]': StorageColumnSchema }),
  'primaryKey?': PrimaryKeySchema,
  uniques: UniqueConstraintSchema.array().readonly(),
  indexes: IndexSchema.array().readonly(),
  foreignKeys: ForeignKeySchema.array().readonly(),
  'control?': ControlPolicySchema,
  'checks?': CheckConstraintSchema.array().readonly(),
});
