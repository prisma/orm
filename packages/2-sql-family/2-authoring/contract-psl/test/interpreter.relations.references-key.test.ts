import { describe, expect, it } from 'vitest';
import { createTestSqlNamespace } from '../../../1-core/contract/test/test-support';
import { fixtureInterpreterTypes } from './fixture-codec-descriptors';
import { interpretSqlContract, postgresScalarTypeDescriptors, postgresTarget } from './fixtures';

function diagnosticsOf(schema: string) {
  const result = interpretSqlContract(schema, {
    ...fixtureInterpreterTypes,
    target: postgresTarget,
    scalarColumnDescriptors: postgresScalarTypeDescriptors,
    composedExtensionContracts: new Map(),
    createNamespace: createTestSqlNamespace,
    requiredCapabilities: ['db.scalarList'],
  });
  return result.ok
    ? []
    : result.failure.diagnostics.map(({ code, message, span }) => ({
        code,
        message,
        line: span?.start.line,
      }));
}

function parcelTo(warehouse: string) {
  return `model Parcel {
  id            Int    @id
  warehouseCode String
  warehouse     Warehouse @relation(fields: [warehouseCode], references: [code])
}

model Warehouse {
${warehouse}
}
`;
}

function parcelToTenant(warehouse: string) {
  return `model Parcel {
  id            Int    @id
  tenantId      Int
  warehouseCode String
  warehouse     Warehouse @relation(fields: [tenantId, warehouseCode], references: [tenantId, code])
}

model Warehouse {
${warehouse}
}
`;
}

const singleFieldRefusal = {
  code: 'PSL_NON_UNIQUE_REFERENCES',
  message:
    'Relation field "Parcel.warehouse" references "Warehouse.code", which is neither the primary key nor unique, so no foreign key can reference it. Add @unique to "Warehouse.code", or reference the primary key or a unique key of "Warehouse".',
  line: 4,
};

const twoFieldRefusal = {
  code: 'PSL_NON_UNIQUE_REFERENCES',
  message:
    'Relation field "Parcel.warehouse" references "Warehouse.tenantId", "Warehouse.code", which are together neither the primary key nor unique, so no foreign key can reference them. Add @@unique([tenantId, code]) to "Warehouse", or reference the primary key or a unique key of "Warehouse".',
  line: 5,
};

describe('the fields a relation references', () => {
  it.each([
    ['no key', '  id   Int @id\n  code String'],
    [
      'only a larger @@unique',
      '  id   Int @id\n  area String\n  code String\n  @@unique([area, code])',
    ],
    ['only a plain index', '  id   Int @id\n  code String\n  @@index([code])'],
    [
      'only a partial unique index',
      '  id   Int @id\n  code String\n  @@index([code], where: sql`id > 0`, map: "code_key", unique: true)',
    ],
  ])('are refused at the @relation attribute when they have %s', (_key, warehouse) => {
    expect(diagnosticsOf(parcelTo(warehouse))).toEqual([singleFieldRefusal]);
  });

  it.each([
    ['the @id', '  code String @id'],
    ['@unique', '  id   Int @id\n  code String @unique'],
    ['a single-field @@unique', '  id   Int @id\n  code String\n  @@unique([code])'],
    ['a unique index', '  id   Int @id\n  code String\n  @@index([code], unique: true)'],
    [
      'a mapped column with @unique',
      '  id   Int @id\n  code String @unique @map("warehouse_code")',
    ],
  ])('are accepted when they have %s', (_key, warehouse) => {
    expect(diagnosticsOf(parcelTo(warehouse))).toEqual([]);
  });

  it.each([
    ['a key over each of them alone', '  tenantId Int    @unique\n  code     String @id'],
    [
      'only a larger @@id',
      '  tenantId Int\n  code     String\n  shelf    Int\n  @@id([tenantId, code, shelf])',
    ],
  ])('are refused together when they have %s', (_key, warehouse) => {
    expect(diagnosticsOf(parcelToTenant(warehouse))).toEqual([twoFieldRefusal]);
  });

  it.each([
    ['the @@id', '  tenantId Int\n  code     String\n  @@id([tenantId, code])'],
    [
      'a @@unique in another order',
      '  id       Int @id\n  tenantId Int\n  code     String\n  @@unique([code, tenantId])',
    ],
  ])('are accepted together when they have %s', (_key, warehouse) => {
    expect(diagnosticsOf(parcelToTenant(warehouse))).toEqual([]);
  });

  it('are refused in a relation from a model to itself', () => {
    expect(
      diagnosticsOf(`model Shelf {
  id        Int     @id
  label     String
  aboveName String?
  above     Shelf?  @relation("stack", fields: [aboveName], references: [label])
  below     Shelf[] @relation("stack")
}
`),
    ).toEqual([
      expect.objectContaining({
        code: 'PSL_NON_UNIQUE_REFERENCES',
        message: expect.stringContaining('"Shelf.above" references "Shelf.label"'),
      }),
    ]);
  });

  it('are not reported when the key they have is refused itself', () => {
    expect(
      diagnosticsOf(
        parcelTo('  id   Int @id\n  code String\n  @@unique([code], unknown: true)'),
      ).map(({ code }) => code),
    ).not.toContain('PSL_NON_UNIQUE_REFERENCES');
  });
});
