import {
  defineContract,
  field,
  model,
  postgres18,
  postgresDriver,
  rel,
} from '@internal/postgres/contract-builder';
import { createDevDatabase, startRecordingProxy, timeouts, withClient } from '@repo/test-utils';
import { SignJWT } from 'jose';
import { expect, it } from 'vitest';
import supabasePack from '../src/exports/pack';
import { supabase } from '../src/exports/runtime';
import { grantDevDatabaseSchema } from './fixtures/dev-database-grants';
import { fixtureJwt } from './fixtures/example-app/db';
import { setUpSupabaseMockSchema } from './fixtures/supabase-reference/set-up-mock-schema';

const id = () => field.column({ codecId: 'pg/int4@1' }).id();
const ItemBase = model('Item', {
  fields: { id: id(), orderId: field.column({ codecId: 'pg/int4@1' }) },
});
const Order = model('Order', { fields: { id: id() } })
  .relations({ items: rel.hasMany(ItemBase, { by: 'orderId' }) })
  .sql({ table: 'held_order' });
const Item = ItemBase.relations({
  order: rel.belongsTo(Order, { from: 'orderId', to: 'id' }),
}).sql({ table: 'held_item' });
const contract = defineContract({
  requiredCapabilities: [...postgres18, ...postgresDriver],
  extensions: { supabase: supabasePack },
  models: { Order, Item },
});

it(
  'sends BEGIN with the first statement of an ORM write under a Supabase role',
  async () => {
    const database = await createDevDatabase();
    await withClient(database.connectionString, async (client) => {
      await setUpSupabaseMockSchema(client);
      await grantDevDatabaseSchema(client);
      await client.query('CREATE TABLE public.held_order (id int PRIMARY KEY)');
      await client.query(
        'CREATE TABLE public.held_item (id int PRIMARY KEY, "orderId" int NOT NULL REFERENCES public.held_order, role text NOT NULL DEFAULT current_user)',
      );
      await client.query('GRANT ALL ON public.held_order, public.held_item TO authenticated');
    });
    const proxy = await startRecordingProxy(database.connectionString);
    const db = await supabase({
      contract,
      url: proxy.url,
      jwtSecret: fixtureJwt,
      verifyContractSignature: false,
    });
    try {
      const jwt = await new SignJWT({ sub: crypto.randomUUID(), role: 'authenticated' })
        .setProtectedHeader({ alg: 'HS256' })
        .setExpirationTime('1h')
        .sign(new TextEncoder().encode(fixtureJwt));
      const user = await db.asUser(jwt);
      const createOrder = (id: number) =>
        user.orm.public.Order.create({ id, items: (items) => items.create([{ id }]) });
      await createOrder(1);
      proxy.interfere();

      await createOrder(2);

      const setsRole = 'SELECT';
      expect(proxy.sent()).toEqual([setsRole, setsRole, 'BEGIN+INSERT', 'INSERT', 'COMMIT']);
      const writtenBy = await withClient(database.connectionString, (client) =>
        client.query('SELECT role FROM public.held_item'),
      );
      expect(writtenBy.rows).toEqual([{ role: 'authenticated' }, { role: 'authenticated' }]);
    } finally {
      await db.close();
      await proxy.close();
      await database.close();
    }
  },
  timeouts.spinUpPpgDev,
);
