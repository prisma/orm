import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import { describe, expect, it } from 'vitest';
import { createTestSqlNamespace } from '../../../1-core/contract/test/test-support';
import { fixtureInterpreterTypes } from './fixture-codec-descriptors';
import { fixtureDataTypeSupport } from './fixture-data-types';
import {
  createBuiltinLikeControlMutationDefaults,
  fixturePostgresTypeNamespace,
  interpretSqlContract,
  postgresScalarTypeDescriptors,
  postgresTarget,
  sqliteScalarAuthoringTypes,
  sqliteScalarColumnDescriptors,
  sqliteTarget,
  valueObjectRef,
} from './fixtures';

function userFieldsAndColumns(contract: Contract) {
  const [namespaceId = ''] = Object.keys(contract.storage.namespaces);
  return {
    fields: contract.domain.namespaces[namespaceId]?.models['User']?.fields,
    columns: (contract.storage as SqlStorage).namespaces[namespaceId]?.entries.table?.['User']
      ?.columns,
  };
}

const jsonbStorage = { valueObjectStorageType: 'Jsonb' } as const;

function interpretPostgres(
  schema: string,
  valueObjectStorage: { readonly valueObjectStorageType?: string } = jsonbStorage,
) {
  return interpretSqlContract(schema, {
    target: postgresTarget,
    scalarColumnDescriptors: postgresScalarTypeDescriptors,
    authoringContributions: {
      type: fixturePostgresTypeNamespace,
      dataTypes: fixtureDataTypeSupport.entries,
      ...valueObjectStorage,
    },
    composedExtensionContracts: new Map(),
    createNamespace: createTestSqlNamespace,
    ...fixtureInterpreterTypes,
    requiredCapabilities: { db: { scalarList: true } },
    controlMutationDefaults: createBuiltinLikeControlMutationDefaults(),
  });
}

const userWithAddresses = `type Address {
  street String
}

model User {
  id        Int       @id
  home      Address?
  addresses Address[]
}`;

const idField = { nullable: false, type: { kind: 'scalar', codecId: 'pg/int4@1' }, many: false };
const idColumn = { many: false, dataType: 'pg/int4', codecId: 'pg/int4@1', nullable: false };
function addressFields(namespaceId = 'public') {
  return {
    home: { nullable: true, type: valueObjectRef('Address', namespaceId), many: false },
    addresses: {
      nullable: false,
      type: valueObjectRef('Address', namespaceId),
      many: { elementNullable: false },
    },
  };
}

describe('interpretPslDocumentToSqlContract value-object storage', () => {
  describe('value-object fields keep the target-declared storage column', () => {
    it('stores a value-object field, optional or list, in one column of the storage type the stack declares', () => {
      const result = interpretPostgres(userWithAddresses);

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(userFieldsAndColumns(result.value)).toEqual({
        fields: { id: idField, ...addressFields() },
        columns: {
          id: idColumn,
          home: { many: false, dataType: 'pg/jsonb', codecId: 'pg/jsonb@1', nullable: true },
          addresses: { many: false, dataType: 'pg/jsonb', codecId: 'pg/jsonb@1', nullable: false },
        },
      });
    });

    it('stores value-object fields in the storage type the sqlite target declares', () => {
      const result = interpretSqlContract(userWithAddresses, {
        target: sqliteTarget,
        scalarColumnDescriptors: sqliteScalarColumnDescriptors,
        authoringContributions: {
          type: sqliteScalarAuthoringTypes,
          valueObjectStorageType: 'Json',
        },
        composedExtensionContracts: new Map(),
        createNamespace: createTestSqlNamespace,
        ...fixtureInterpreterTypes,
        requiredCapabilities: { db: {} },
        controlMutationDefaults: createBuiltinLikeControlMutationDefaults(),
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(userFieldsAndColumns(result.value)).toEqual({
        fields: {
          id: {
            nullable: false,
            type: { kind: 'scalar', codecId: 'sqlite/integer@1' },
            many: false,
          },
          ...addressFields('__unbound__'),
        },
        columns: {
          id: {
            many: false,
            dataType: 'sqlite/integer',
            codecId: 'sqlite/integer@1',
            nullable: false,
          },
          home: { many: false, dataType: 'sqlite/text', codecId: 'sqlite/json@1', nullable: true },
          addresses: {
            many: false,
            dataType: 'sqlite/text',
            codecId: 'sqlite/json@1',
            nullable: false,
          },
        },
      });
    });

    it('keeps a database default on a value-object field', () => {
      const result = interpretPostgres(`type Address {
  street String
}

model User {
  id   Int     @id
  home Address @default(sql\`'{}'::jsonb\`)
}`);

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(userFieldsAndColumns(result.value)).toEqual({
        fields: {
          id: idField,
          home: { nullable: false, type: valueObjectRef('Address'), many: false },
        },
        columns: {
          id: idColumn,
          home: {
            many: false,
            dataType: 'pg/jsonb',
            codecId: 'pg/jsonb@1',
            nullable: false,
            default: { kind: 'function', expression: "'{}'::jsonb" },
          },
        },
      });
    });
  });

  it('reads a list literal and a JSON literal as the same default of the one column of a list of value objects', () => {
    const result = interpretPostgres(`type Address {
  street String
}

model User {
  id       Int       @id
  emptyA   Address[] @default([])
  emptyB   Address[] @default(json\`[]\`)
  filledA  Address[] @default([json\`{"street": "x"}\`])
  filledB  Address[] @default(json\`[{"street": "x"}]\`)
}`);

    expect(result.ok ? [] : result.failure.diagnostics).toEqual([]);
    if (!result.ok) return;
    const jsonbWithDefault = (value: unknown) => ({
      many: false,
      dataType: 'pg/jsonb',
      codecId: 'pg/jsonb@1',
      nullable: false,
      default: { kind: 'literal', value },
    });
    expect(userFieldsAndColumns(result.value).columns).toEqual({
      id: idColumn,
      emptyA: jsonbWithDefault([]),
      emptyB: jsonbWithDefault([]),
      filledA: jsonbWithDefault([{ street: 'x' }]),
      filledB: jsonbWithDefault([{ street: 'x' }]),
    });
  });

  it('refuses a list literal as the default of a single value object', () => {
    const result = interpretPostgres(`type Address {
  street String
}

model User {
  id   Int     @id
  home Address @default([])
}`);

    expect(result.ok ? [] : result.failure.diagnostics).toEqual([
      {
        code: 'PSL_VALUE_TYPE_INCOMPATIBLE',
        message: 'Field "User.home": Expected json`...`; got a list',
        sourceId: 'schema.prisma',
        span: {
          start: { offset: 90, line: 7, column: 25 },
          end: { offset: 92, line: 7, column: 27 },
        },
      },
    ]);
  });

  it('links a multi-table-inheritance variant to a base keyed by a value-object field', () => {
    const result = interpretPostgres(`type Key {
  a Int
}

model Base {
  key  Key    @id
  kind String

  @@discriminator(kind)
}

model Child {
  extra String

  @@base(Base, "child")
  @@map("child")
}`);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.domain.namespaces['public']?.models['Child']?.fields).toEqual({
      extra: { nullable: false, type: { kind: 'scalar', codecId: 'pg/text@1' }, many: false },
    });
    const tables = (result.value.storage as SqlStorage).namespaces['public']?.entries.table;
    expect(tables?.['child']).toEqual({
      columns: {
        key: { many: false, dataType: 'pg/jsonb', codecId: 'pg/jsonb@1', nullable: false },
        extra: { many: false, dataType: 'pg/text', codecId: 'pg/text@1', nullable: false },
      },
      primaryKey: { columns: ['key'] },
      uniques: [],
      indexes: [],
      foreignKeys: [
        {
          source: { namespaceId: 'public', tableName: 'child', columns: ['key'] },
          target: { namespaceId: 'public', tableName: 'Base', columns: ['key'] },
          onDelete: 'cascade',
          index: { primaryKey: true },
        },
      ],
    });
  });

  it('refuses each value-object field when the stack declares no value-object storage type', () => {
    // The scalar map still contains Jsonb/Json entries; the family layer
    // must not fall back to hardcoded type names.
    const result = interpretPostgres(userWithAddresses, {});

    expect(result.ok ? [] : result.failure.diagnostics).toEqual([
      {
        code: 'PSL_UNSUPPORTED_FIELD_TYPE',
        message:
          'Field "User.home" is typed by the composite type "Address", but the adapter of the stack declares no storage type for value objects, so the field has no column to be stored in.',
        sourceId: 'schema.prisma',
        span: {
          start: { offset: 75, line: 7, column: 3 },
          end: { offset: 93, line: 7, column: 21 },
        },
      },
      {
        code: 'PSL_UNSUPPORTED_FIELD_TYPE',
        message:
          'Field "User.addresses" is typed by the composite type "Address", but the adapter of the stack declares no storage type for value objects, so the field has no column to be stored in.',
        sourceId: 'schema.prisma',
        span: {
          start: { offset: 96, line: 8, column: 3 },
          end: { offset: 115, line: 8, column: 22 },
        },
      },
    ]);
  });
});

describe('composite types with the same name in two namespaces', () => {
  it('are refused, since every value object is stored in the default storage namespace', () => {
    const result = interpretPostgres(`namespace public {
  type Address {
    street String
  }
  model User {
    id   Int     @id
    home Address
  }
}

namespace auth {
  type Address {
    zip Int
  }
  model Account {
    id   Int     @id
    home Address
  }
}
`);
    expect(
      result.ok
        ? []
        : result.failure.diagnostics.map(({ code, message, span }) => ({
            code,
            message,
            line: span?.start.line,
          })),
    ).toEqual([
      {
        code: 'PSL_DUPLICATE_DECLARATION',
        message:
          'Composite type "Address" is declared in namespace "public" and in namespace "auth". Every composite type is stored in the default storage namespace, so composite type names must differ across namespaces. Rename one of them.',
        line: 12,
      },
    ]);
  });
});
