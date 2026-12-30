import {
  defineContract,
  extension,
  postgres18,
  postgresDriver,
} from '@internal/postgres/contract-builder';
import postgres from '@internal/postgres/runtime';
import { createDevDatabase, timeouts } from '@repo/test-utils';
import { expect, it } from 'vitest';
import { hstore } from '../src/exports/column-types';
import hstorePack from '../src/exports/pack';
import hstoreRuntime from '../src/exports/runtime';
import { controlClient } from './helpers/control';

const contract = defineContract(
  {
    requiredCapabilities: [...postgres18, ...postgresDriver],
    extensions: { hstore: hstorePack },
    entities: [extension('hstore')],
  },
  ({ field, model, rel, type }) => {
    const Item = model('Item', {
      fields: {
        id: field.column(type.Int()).id(),
        ownerId: field.column(type.Int()),
        attributes: field.column(hstore()),
      },
    });
    return {
      models: {
        Owner: model('Owner', { fields: { id: field.column(type.Int()).id() } })
          .relations({ items: rel.hasMany(Item, { by: 'ownerId' }) })
          .sql({ table: 'owner' }),
        Item: Item.sql({ table: 'item' }),
      },
    };
  },
);

it(
  'reads the hstore field of an included row',
  async () => {
    const database = await createDevDatabase();
    const control = await controlClient(database.connectionString);
    const db = postgres({ contract, url: database.connectionString, extensions: [hstoreRuntime] });
    try {
      const init = await control.dbInit(contract);
      if (!init.ok) expect.unreachable(JSON.stringify(init.failure, null, 2));
      const attributes = { note: null, 'a "quoted" => key': 'back\\slash, comma', word: 'NULL' };
      await db.orm.public.Owner.create({ id: 1 });
      await db.orm.public.Item.create({ id: 1, ownerId: 1, attributes });

      const owners = await db.orm.public.Owner.include('items').all();

      expect(owners).toEqual([{ id: 1, items: [{ id: 1, ownerId: 1, attributes }] }]);
    } finally {
      await db.close();
      await control.close();
      await database.close();
    }
  },
  timeouts.spinUpPpgDev,
);
