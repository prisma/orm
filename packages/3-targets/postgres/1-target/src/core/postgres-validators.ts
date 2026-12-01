import { type } from 'arktype';

export const PostgresForeignKeySchema = type({
  '+': 'reject',
  kind: "'foreign_key'",
  name: 'string',
  namespaceId: 'string',
  tableName: 'string',
  columns: type.string.array().readonly(),
  references: {
    namespaceId: 'string',
    tableName: 'string',
    columns: type.string.array().readonly(),
  },
  'onDelete?': "'noAction' | 'restrict' | 'cascade' | 'setNull' | 'setDefault'",
  'onDeleteColumns?': type.string.array().readonly(),
  'onUpdate?': "'noAction' | 'restrict' | 'cascade' | 'setNull' | 'setDefault'",
});

export const PostgresRoleSchema = type({
  kind: "'role'",
  name: 'string',
  namespaceId: 'string',
  'control?': "'external'",
});

export const PostgresRlsPolicySchema = type({
  kind: "'policy'",
  name: 'string',
  'prefix?': 'string',
  tableName: 'string',
  namespaceId: 'string',
  operation: "'select' | 'insert' | 'update' | 'delete' | 'all'",
  roles: type.string.array().readonly(),
  'using?': 'string',
  'withCheck?': 'string',
  permissive: 'boolean',
});

export const PostgresRlsEnablementSchema = type({
  kind: "'rls'",
  tableName: 'string',
  namespaceId: 'string',
});

export const PostgresNativeEnumSchema = type({
  kind: "'postgres-enum'",
  typeName: 'string',
  members: type.string.array().readonly(),
  'control?': "'managed' | 'tolerated' | 'external' | 'observed'",
});

export const PostgresExtensionSchema = type({
  '+': 'reject',
  kind: "'extension'",
  name: 'string',
  'control?': "'managed' | 'tolerated' | 'external' | 'observed'",
});
