import type { OrderLineItemInput, StatusEntryInput } from '../contract';
import type { Db } from '../db';

export function getUserOrders(db: Db, userId: string) {
  return db.orm.Order.where({ userId }).all();
}

export function getOrderById(db: Db, id: string) {
  return db.orm.Order.where({ id }).first();
}

export function getOrderWithUser(db: Db, id: string) {
  return db.orm.Order.include('user').where({ id }).first();
}

export function createOrder(
  db: Db,
  order: {
    userId: string;
    items: ReadonlyArray<OrderLineItemInput>;
    shippingAddress: string;
    type: Db['enums']['OrderType']['Value'];
    statusHistory: ReadonlyArray<StatusEntryInput>;
  },
) {
  return db.orm.Order.create({
    userId: order.userId,
    items: [...order.items],
    shippingAddress: order.shippingAddress,
    type: order.type,
    statusHistory: [...order.statusHistory],
  });
}

export function deleteOrder(db: Db, id: string) {
  return db.orm.Order.where({ id }).deleteFirst();
}

export function updateOrderStatus(db: Db, orderId: string, entry: StatusEntryInput) {
  return db.orm.Order.where({ id: orderId }).updateFirst((u) => [u.statusHistory.push(entry)]);
}
