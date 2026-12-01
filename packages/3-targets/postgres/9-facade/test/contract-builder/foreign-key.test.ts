import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { PostgresForeignKey, PostgresSchema } from '@internal/target-postgres/types';
import { describe, expect, it } from 'vitest';
import { defineContract, field, foreignKey, model } from '../../src/exports/contract-builder';

const int = { codecId: 'pg/int4@1' } as const;

const Parent = model('Parent', {
  fields: {
    tenantId: field.column(int).column('tenant_id'),
    id: field.column(int).column('parent_id'),
  },
})
  .attributes(({ fields, constraints }) => ({ id: constraints.id([fields.tenantId, fields.id]) }))
  .sql({ table: 'parent' });

const Child = model('Child', {
  fields: {
    id: field.column(int).id().column('child_id'),
    tenantId: field.column(int).column('tenant_id'),
    parentId: field.column(int).optional().column('parent_id'),
  },
}).sql({ table: 'child' });

describe('foreignKey authoring', () => {
  it('preserves mapped physical columns and a partial delete action without adding client relations', () => {
    const contract = defineContract({
      models: { Parent, Child },
      entities: [
        foreignKey(Child, Parent, {
          name: 'child_parent_fk',
          columns: ['tenant_id', 'parent_id'],
          references: ['tenant_id', 'parent_id'],
          onDelete: 'setNull',
          onDeleteColumns: ['parent_id'],
          onUpdate: 'cascade',
        }),
      ],
    });
    const namespace = contract.storage.namespaces['public'];
    if (!(namespace instanceof PostgresSchema)) throw new Error('Expected PostgreSQL namespace');
    const key = namespace.foreign_key[JSON.stringify(['child', 'child_parent_fk'])];
    expect(key).toBeInstanceOf(PostgresForeignKey);
    expect(key).toMatchObject({
      name: 'child_parent_fk',
      namespaceId: 'public',
      tableName: 'child',
      columns: ['tenant_id', 'parent_id'],
      references: {
        namespaceId: 'public',
        tableName: 'parent',
        columns: ['tenant_id', 'parent_id'],
      },
      onDelete: 'setNull',
      onDeleteColumns: ['parent_id'],
      onUpdate: 'cascade',
    });
    expect(contract.domain.namespaces['public']?.models['Child']?.relations).toEqual({});
    expect(namespace.table['child']?.foreignKeys).toEqual([]);
    const reloaded = new PostgresContractSerializer().deserializeContract(
      JSON.parse(JSON.stringify(contract)),
    );
    expect(reloaded.storage).toEqual(contract.storage);
    expect(reloaded.domain).toEqual(contract.domain);
  });

  it('refuses a target that is not part of the contract', () => {
    expect(() =>
      defineContract({
        models: { Child },
        entities: [
          foreignKey(Child, Parent, {
            name: 'child_parent_fk',
            columns: ['parent_id'],
            references: ['parent_id'],
          }),
        ],
      }),
    ).toThrow(/models of this contract/);
  });
});
