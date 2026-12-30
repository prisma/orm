import {
  defineContract,
  field,
  model,
  postgres18,
  postgresDriver,
  rel,
} from '../../src/exports/contract-builder';
import type postgres from '../../src/exports/runtime';

const ItemBase = model('Item', {
  fields: {
    id: field.column({ codecId: 'pg/int4@1' }).id(),
    orderId: field.column({ codecId: 'pg/int4@1' }),
    cents: field.column({ codecId: 'pg/int4@1' }),
  },
});
const OrderBase = model('Order', {
  fields: {
    id: field.column({ codecId: 'pg/int4@1' }).id(),
    freight: field.column({ codecId: 'pg/int4@1' }),
  },
});

/** Orders with items: creating one with its items takes two statements, so the ORM opens a transaction. */
export const contract = defineContract({
  requiredCapabilities: [...postgres18, ...postgresDriver],
  models: {
    Item: ItemBase.relations({
      order: rel.belongsTo(OrderBase, { from: 'orderId', to: 'id' }),
    }).sql({ table: 'held_begin_item' }),
    Order: OrderBase.relations({ items: rel.hasMany(ItemBase, { by: 'orderId' }) }).sql({
      table: 'held_begin_order',
    }),
  },
});

export type Client = ReturnType<typeof postgres<typeof contract>>;
export type Options = Parameters<typeof postgres<typeof contract>>[0];
export type Middleware = NonNullable<Options['middleware']>[number];

/** The server refuses an order with this freight, and an item with this price. */
export const TOO_MUCH = 5000;

export const dropTables = 'DROP TABLE IF EXISTS held_begin_item, held_begin_order';
export const truncateTables = 'TRUNCATE held_begin_item, held_begin_order';
export const createTables = `
  ${dropTables};
  CREATE TABLE held_begin_order (id int PRIMARY KEY, freight int NOT NULL CHECK (freight < ${TOO_MUCH}));
  CREATE TABLE held_begin_item (id int PRIMARY KEY, "orderId" int NOT NULL REFERENCES held_begin_order, cents int NOT NULL CHECK (cents < ${TOO_MUCH}));
`;

export function createOrder(
  { orm }: Pick<Client, 'orm'>,
  id: number,
  { freight = 1, cents = 1 }: { readonly freight?: number; readonly cents?: number } = {},
) {
  return orm.public.Order.create({
    id,
    freight,
    items: (items) => items.create([{ id: id * 10, cents }]),
  });
}

/** Records the transactions, statements and calls a middleware sees, with their outcomes. */
export function recorder(events: string[]): Middleware {
  return {
    name: 'recorder',
    familyId: 'sql',
    async activityStarted({ kind }) {
      events.push(`${kind} started`);
    },
    async activityEnded({ kind }, { outcome }) {
      events.push(`${kind} ended ${outcome}`);
    },
    async activityFinalized({ kind }, { outcome }) {
      events.push(`${kind} finalized ${outcome}`);
    },
  };
}
