import { int4Column, textColumn } from '@internal/adapter-postgres/column-types';
import sqlFamilyPack from '@internal/family-sql/pack';
import { assembleDataTypes } from '@internal/framework-components/codec';
import { field, model } from '@internal/sql-contract-ts/contract-builder';
import { defineContract } from '@internal/sql-contract-ts/test';
import type { Expression } from '@internal/sql-relational-core/expression';
import { assemblePostgresCodecRegistryWithBuiltins } from '@internal/target-postgres/codecs';
import postgresPack from '@internal/target-postgres/pack';
import { postgresCreateNamespace } from '@internal/target-postgres/types';
import { test } from 'vitest';
import type { Db } from '../../src/exports/types';

const dataTypeLookup = assembleDataTypes([postgresPack]).lookup;

const Item = model('Item', {
  fields: {
    id: field.column(int4Column).id(),
    name: field.column(textColumn),
    tags: field.column(textColumn).many(),
  },
}).sql({ table: 'item' });

const contract = defineContract({
  codecLookup: assemblePostgresCodecRegistryWithBuiltins([], dataTypeLookup),
  dataTypeLookup,
  family: sqlFamilyPack,
  target: postgresPack,
  createNamespace: postgresCreateNamespace,
  models: { Item },
});

declare const db: Db<typeof contract>;
declare const p: {
  names: Expression<{ codecId: 'pg/text@1'; nullable: false; many: true; elementNullable: false }>;
  name: Expression<{ codecId: 'pg/text@1'; nullable: false }>;
  ids: Expression<{ codecId: 'pg/int4@1'; nullable: false; many: true; elementNullable: false }>;
};

test('an update callback writes a list expression to a list column and one value to a scalar column', () => {
  db.public.item.update(() => ({ tags: p.names, name: p.name }));
  db.public.item.update((f) => ({ tags: f.tags }));
});

test('an update callback refuses a list for a scalar column and one value for a list column', () => {
  // @ts-expect-error -- a list parameter cannot be written to a scalar column
  db.public.item.update(() => ({ id: p.ids }));
  // @ts-expect-error -- one value cannot be written to a list column
  db.public.item.update(() => ({ tags: p.name }));
  // @ts-expect-error -- a list of another element codec
  db.public.item.update(() => ({ tags: p.ids }));
});

test('an update callback writes a raw expression declared as a list to a list column', () => {
  db.public.item.update((f, fns) => ({
    tags: fns.raw`array_append(${f.tags}, 'x')`.returns({
      codecId: 'pg/text@1',
      many: { elementNullable: false },
    }),
  }));
  // @ts-expect-error -- a raw expression declared as one value cannot be written to a list column
  db.public.item.update((f, fns) => ({
    tags: fns.raw`array_append(${f.tags}, 'x')`.returns('pg/text@1'),
  }));
});
