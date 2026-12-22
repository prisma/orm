import { int4Column, textColumn } from '@internal/adapter-postgres/column-types';
import type { Contract } from '@internal/contract/types';
import { sql } from '@internal/sql-contract/sql-expression';
import type { SqlStorage } from '@internal/sql-contract/types';
import { autoincrement } from '@internal/sql-contract-ts/contract-builder';
import { defineContract, field, model, rel } from '../contract-builder';
import { buildTestContextFromContract } from '../helpers';

const Counter = model('Counter', {
  fields: {
    id: field.column(int4Column).default(autoincrement()).id(),
    label: field.column(textColumn),
    slug: field.column(textColumn).unique(),
  },
}).sql({ table: 'counters' });
function counterWithIndex(name: string, table: string, index: 'plain' | 'partial' | 'expression') {
  return model(name, {
    fields: {
      id: field.column(int4Column).default(autoincrement()).id(),
      slug: field.column(textColumn).unique(),
      code: field.column(textColumn),
    },
  }).sql(({ cols, constraints }) => ({
    table,
    indexes: [
      index === 'plain'
        ? constraints.index([cols.code], { unique: true })
        : index === 'partial'
          ? constraints.index([cols.code], { unique: true, where: sql`(code <> '')` })
          : constraints.index({
              expression: sql`(lower(code))`,
              unique: true,
              name: `${table}_code`,
            }),
    ],
  }));
}
const CodedCounter = counterWithIndex('CodedCounter', 'coded_counters', 'plain');
const PartlyCodedCounter = counterWithIndex(
  'PartlyCodedCounter',
  'partly_coded_counters',
  'partial',
);
const LowerCodedCounter = counterWithIndex(
  'LowerCodedCounter',
  'lower_coded_counters',
  'expression',
);
const Note = model('Note', {
  fields: {
    id: field.column(textColumn).defaultSql('gen_random_uuid()').id(),
    body: field.column(textColumn),
  },
}).sql({ table: 'notes' });
const Setting = model('Setting', {
  fields: {
    id: field.column(int4Column).default(1).id(),
    theme: field.column(textColumn),
  },
}).sql({ table: 'settings' });

const OwnerBase = model('Owner', {
  fields: { id: field.column(int4Column).id() },
});
const FolderBase = model('Folder', {
  fields: {
    id: field.column(textColumn).defaultSql('gen_random_uuid()').id(),
    name: field.column(textColumn),
    ownerId: field.column(int4Column).column('owner_id'),
  },
  relations: { owner: rel.belongsTo(OwnerBase, { from: 'ownerId', to: 'id' }) },
});
const Page = model('Page', {
  fields: {
    id: field.column(int4Column).id(),
    folderId: field.column(textColumn).column('folder_id'),
  },
  relations: { folder: rel.belongsTo(FolderBase, { from: 'folderId', to: 'id' }) },
}).sql({ table: 'pages' });
const Folder = FolderBase.relations({
  pages: rel.hasMany(() => Page, { by: 'folderId' }),
}).sql({ table: 'folders' });
const Owner = OwnerBase.relations({
  folders: rel.hasMany(() => Folder, { by: 'ownerId' }),
}).sql({ table: 'owners' });

const generatedContract: Contract<SqlStorage> = defineContract({
  requiredCapabilities: ['db.defaultInInsert', 'conn.interactiveTransactions'],
  models: {
    Counter,
    CodedCounter,
    PartlyCodedCounter,
    LowerCodedCounter,
    Note,
    Setting,
    Owner,
    Folder,
    Page,
  },
});

export const generatedContext = {
  ...buildTestContextFromContract(generatedContract),
  contract: generatedContract,
};
