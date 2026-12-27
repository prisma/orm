import type { FamilyPackRef, TargetPackRef } from '@internal/framework-components/components';
import { sql } from '@internal/sql-contract/sql-expression';
import { describe, expect, it } from 'vitest';
import { createTestSqlNamespace } from '../../../1-core/contract/test/test-support';
import { testTypeLookups } from '../../../1-core/contract/test/test-type-lookups';
import { type ContractInput, defineContract, field, model, rel } from '../src/contract-builder';
import type { ModelNode, TableNode } from '../src/contract-definition';
import type { AnyRelationBuilder } from '../src/contract-dsl';
import { columnDescriptor } from './helpers/column-descriptor';
import { build, definitionOf, field as fieldNode } from './table-node-helpers';

const int4Column = columnDescriptor('pg/int4@1');

const bareFamilyPack: FamilyPackRef<'sql'> = {
  kind: 'family',
  id: 'sql',
  familyId: 'sql',
  version: '0.0.1',
};

const postgresTargetPack: TargetPackRef<'sql', 'postgres'> = {
  kind: 'target',
  id: 'postgres',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
  defaultNamespaceId: 'public',
};

function defineTestContract(
  models: NonNullable<ContractInput['models']>,
  rest: Pick<ContractInput, 'foreignKeyDefaults'> = {},
) {
  return defineContract({
    ...testTypeLookups,
    family: bareFamilyPack,
    target: postgresTargetPack,
    createNamespace: createTestSqlNamespace,
    ...rest,
    models,
  });
}

const warehouseFields = {
  id: field.column(int4Column).id(),
  code: field.column(int4Column).column('warehouse_code'),
};

function parcelWith(warehouse: AnyRelationBuilder) {
  return model('Parcel', {
    fields: { id: field.column(int4Column).id(), warehouseCode: field.column(int4Column) },
    relations: { warehouse },
  });
}

const toCode = { from: 'warehouseCode', to: 'code' } as const;

const codeNotUnique = expect.objectContaining({
  code: 'CONTRACT.FOREIGN_KEY_INVALID',
  message:
    'Foreign key on model "Parcel" references the fields "code" of model "Warehouse", which are neither its primary key nor unique. Add a unique constraint over exactly those fields, or reference the primary key or a unique key.',
  meta: {
    sourceModel: 'Parcel',
    targetModel: 'Warehouse',
    fields: ['code'],
    reason: 'target-not-unique',
  },
});

describe('the target of a foreign key', () => {
  it('is refused when the referenced field is not unique', () => {
    const Warehouse = model('Warehouse', { fields: warehouseFields });
    expect(() =>
      defineTestContract({
        Warehouse,
        Parcel: parcelWith(rel.belongsTo(Warehouse, toCode).sql({ fk: {} })),
      }),
    ).toThrow(codeNotUnique);
  });

  it('is refused when only a partial unique index covers the referenced field', () => {
    const Warehouse = model('Warehouse', { fields: warehouseFields }).sql(
      ({ cols, constraints }) => ({
        indexes: [constraints.index([cols.code], { unique: true, where: sql`(id > 0)` })],
      }),
    );
    expect(() =>
      defineTestContract({
        Warehouse,
        Parcel: parcelWith(rel.belongsTo(Warehouse, toCode).sql({ fk: {} })),
      }),
    ).toThrow(codeNotUnique);
  });

  it('is refused when a constraints.foreignKey references a field that is not unique', () => {
    const Warehouse = model('Warehouse', { fields: warehouseFields });
    const Parcel = parcelWith(rel.belongsTo(Warehouse, toCode)).sql(({ cols, constraints }) => ({
      foreignKeys: [constraints.foreignKey(cols.warehouseCode, Warehouse.refs.code)],
    }));
    expect(() => defineTestContract({ Warehouse, Parcel })).toThrow(codeNotUnique);
  });

  it('is accepted when the referenced field is unique', () => {
    const Warehouse = model('Warehouse', {
      fields: { ...warehouseFields, code: warehouseFields.code.unique() },
    });
    expect(() =>
      defineTestContract({
        Warehouse,
        Parcel: parcelWith(rel.belongsTo(Warehouse, toCode).sql({ fk: {} })),
      }),
    ).not.toThrow();
  });

  it('is accepted when a unique index covers exactly the referenced field', () => {
    const Warehouse = model('Warehouse', { fields: warehouseFields }).sql(
      ({ cols, constraints }) => ({ indexes: [constraints.index([cols.code], { unique: true })] }),
    );
    expect(() =>
      defineTestContract({
        Warehouse,
        Parcel: parcelWith(rel.belongsTo(Warehouse, toCode).sql({ fk: {} })),
      }),
    ).not.toThrow();
  });

  it('is not checked when the relation or its foreign key creates no constraint', () => {
    const Warehouse = model('Warehouse', { fields: warehouseFields });
    expect(() =>
      defineTestContract({ Warehouse, Parcel: parcelWith(rel.belongsTo(Warehouse, toCode)) }),
    ).not.toThrow();
    expect(() =>
      defineTestContract({
        Warehouse,
        Parcel: parcelWith(rel.belongsTo(Warehouse, toCode).sql({ fk: { constraint: false } })),
      }),
    ).not.toThrow();
    expect(() =>
      defineTestContract(
        { Warehouse, Parcel: parcelWith(rel.belongsTo(Warehouse, toCode).sql({ fk: {} })) },
        { foreignKeyDefaults: { constraint: false, index: true } },
      ),
    ).not.toThrow();
  });
});

describe('the target table of a foreign key', () => {
  const warehouse: TableNode = {
    tableName: 'warehouse',
    columns: ['tenant_id', 'code'].map((columnName) => ({
      columnName,
      descriptor: { codecId: 'pg/int4@1' },
      nullable: false,
    })),
  };
  const parcel: ModelNode = {
    modelName: 'Parcel',
    tableName: 'parcel',
    fields: [fieldNode('id'), fieldNode('tenant_id'), fieldNode('warehouse_code')],
    id: { columns: ['id'] },
    foreignKeys: [
      {
        columns: ['tenant_id', 'warehouse_code'],
        references: { table: 'warehouse', columns: ['tenant_id', 'code'] },
      },
    ],
  };

  it('is refused when the referenced columns are unique only one by one', () => {
    expect(() =>
      build(
        definitionOf([parcel], {
          tables: [
            { ...warehouse, id: { columns: ['tenant_id'] }, uniques: [{ columns: ['code'] }] },
          ],
        }),
      ),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.FOREIGN_KEY_INVALID',
        message:
          'Foreign key on model "Parcel" references the columns "tenant_id", "code" of table "warehouse" in namespace "public", which are neither its primary key nor unique. Add a unique constraint over exactly those columns, or reference the primary key or a unique key.',
        meta: {
          sourceModel: 'Parcel',
          referencedTable: 'warehouse',
          namespaceId: 'public',
          columns: ['tenant_id', 'code'],
          reason: 'target-not-unique',
        },
      }),
    );
  });

  it('is accepted when a unique lists the referenced columns in another order', () => {
    expect(() =>
      build(
        definitionOf([parcel], {
          tables: [{ ...warehouse, uniques: [{ columns: ['code', 'tenant_id'] }] }],
        }),
      ),
    ).not.toThrow();
  });
});
