import { describe, expect, it } from 'vitest';
import type { ForeignKeyNode, IndexNode, ModelNode, TableNode } from '../src/contract-definition';
import { build, columnIndex, definitionOf, field } from './table-node-helpers';

const id = field('id');

const user: ModelNode = {
  modelName: 'User',
  tableName: 'User',
  fields: [id],
  id: { columns: ['id'] },
};

const columns = [field('id'), field('userId'), field('recordedAt', 'pg/timestamptz@1')].map(
  ({ fieldName: _f, ...column }) => column,
);

function auditTable(indexes: readonly IndexNode[], foreignKey: Partial<ForeignKeyNode>): TableNode {
  return {
    tableName: 'audit_rows',
    columns,
    id: { columns: ['id'] },
    indexes,
    foreignKeys: [
      {
        columns: ['userId'],
        references: { table: 'User', columns: ['id'] },
        index: true,
        ...foreignKey,
      },
    ],
  };
}

function auditRows(table: TableNode) {
  return build(definitionOf([user], { tables: [table] })).storage.namespaces['public']?.entries
    .table?.['audit_rows'];
}

describe('a foreign key beside an index with ordering', () => {
  it('derives no backing index when a declared index orders exactly its columns', () => {
    const rows = auditRows(
      auditTable(
        [{ ...columnIndex([{ name: 'userId', direction: 'desc' }]), map: 'audit_user' }],
        {},
      ),
    );
    expect(rows?.indexes.map((index) => index.columns)).toEqual([
      [{ name: 'userId', direction: 'desc' }],
    ]);
    expect(rows?.foreignKeys[0]?.index).toEqual({ name: 'audit_user' });
  });

  it('keeps the derived backing index beside a wider ordered index', () => {
    const rows = auditRows(
      auditTable([columnIndex([{ name: 'userId', direction: 'desc' }, 'recordedAt'])], {}),
    );
    expect(rows?.indexes.map((index) => index.columns)).toEqual([
      [{ name: 'userId', direction: 'desc' }, 'recordedAt'],
      ['userId'],
    ]);
  });

  it('names an ordered index that starts with its columns as its backing index', () => {
    const rows = auditRows(
      auditTable(
        [
          {
            ...columnIndex([{ name: 'userId', direction: 'desc' }, 'recordedAt']),
            map: 'audit_user_recorded',
          },
        ],
        { index: 'audit_user_recorded' },
      ),
    );
    expect(rows?.indexes).toHaveLength(1);
    expect(rows?.foreignKeys[0]?.index).toEqual({ name: 'audit_user_recorded' });
  });
});
