import assert from 'node:assert/strict';
import { test } from 'node:test';
import { differences } from './check.ts';

const customer = { id: 1, city: null };

test('equal answers have no differences', () => {
  assert.deepEqual(differences({ customer }, { customer: { city: null, id: 1 } }), []);
});

test('a changed value, a missing row and a missing answer are differences', () => {
  const expected = { customer, customers: [customer, customer], edit: customer };
  const actual = { customer: { id: 1, city: '' }, customers: [customer] };
  assert.deepEqual(differences(expected, actual), ['customer', 'customers', 'edit']);
});

test('the same moment written in two formats is equal, and another moment is not', () => {
  const expected = { order: { placedAt: '2026-12-01T10:00:00.1+00:00' } };
  assert.deepEqual(differences(expected, { order: { placedAt: '2026-12-01T10:00:00.100Z' } }), []);
  assert.deepEqual(differences(expected, { order: { placedAt: '2026-12-01T10:00:00.101Z' } }), [
    'order',
  ]);
});

test('items may come in any order, and customers may not', () => {
  const items = [
    { id: 1, orderId: 7 },
    { id: 2, orderId: 7 },
  ];
  assert.deepEqual(differences({ items }, { items: items.toReversed() }), []);
  const customers = [{ id: 1 }, { id: 2 }];
  assert.deepEqual(differences({ customers }, { customers: customers.toReversed() }), [
    'customers',
  ]);
});
