/** Includes from a view on SQLite. */

import { rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { defineContract, sqlite3_39, sqliteDriver } from '@internal/sqlite/contract-builder';
import sqlite from '@internal/sqlite/runtime';
import { dirname, join } from 'pathe';
import { afterAll, beforeAll } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import { data, describeIncludesFromAView, type Models, type OpenDb } from './includes-from-a-view';
import { capabilitiesFor, type Loading } from './includes-from-a-view-contract';

const contractOf = (loading: Loading) =>
  defineContract(
    {
      requiredCapabilities: capabilitiesFor(loading, [...sqlite3_39, ...sqliteDriver]),
    },
    ({ field, model, rel, type }) => {
      const CustomerBase = model('Customer', {
        fields: { id: field.column(type.Int()).id(), name: field.column(type.String()) },
      });
      const Order = model('Order', {
        fields: {
          id: field.column(type.Int()).id(),
          customerId: field.column(type.Int()),
          year: field.column(type.Int()),
          price: field.column(type.Int()),
        },
      }).sql({ table: 'order' });
      const Label = model('Label', {
        fields: { id: field.column(type.Int()).id(), text: field.column(type.String()) },
      }).sql({ table: 'label' });
      const CustomerLabel = model('CustomerLabel', {
        fields: { customerId: field.column(type.Int()), labelId: field.column(type.Int()) },
      })
        .attributes(({ fields, constraints }) => ({
          id: constraints.id([fields.customerId, fields.labelId]),
        }))
        .sql({ table: 'customer_label' });
      const LineBase = model('Line', {
        fields: {
          n: field.column(type.Int()),
          customerId: field.column(type.Int()).optional(),
          year: field.column(type.Int()),
        },
      });
      const labels = {
        through: () => CustomerLabel,
        from: 'customerId',
        to: 'labelId',
      } as const;
      const Customer = CustomerBase.relations({
        lines: rel.hasMany(() => LineBase, { by: 'customerId' }),
        labels: rel.manyToMany(() => Label, labels),
      }).sql({ table: 'customer' });
      const Line = LineBase.relations({
        customer: rel.belongsTo(CustomerBase, { from: 'customerId', to: 'id', optional: true }),
        orders: rel.hasMany(() => Order, {
          by: ['customerId', 'year'],
          localFields: ['customerId', 'year'],
        }),
        labels: rel.manyToMany(() => Label, { ...labels, localFields: 'customerId' }),
      }).sql({ view: 'line' });
      const WrongKey = model('WrongKey', {
        fields: {
          key: field.column(type.Int()).unique(),
          customerId: field.column(type.Int()),
        },
        relations: {
          customer: rel.belongsTo(CustomerBase, { from: 'customerId', to: 'id', optional: true }),
        },
      }).sql({ view: 'wrong_key' });
      const NodeBase = model('Node', {
        fields: { id: field.column(type.Int()), bossId: field.column(type.Int()).optional() },
      });
      const Node = NodeBase.relations({
        boss: rel.belongsTo(NodeBase, { from: 'bossId', to: 'id', optional: true }),
        reports: rel.hasMany(() => NodeBase, { by: 'bossId', localFields: 'id' }),
      }).sql({ view: 'node' });
      return { models: { Customer, Order, Label, CustomerLabel, Line, WrongKey, Node } };
    },
  );

withTempDir(({ createTempDir }) => {
  let path: string;

  beforeAll(() => {
    path = join(createTempDir(), 'views.db');
    const db = new DatabaseSync(path);
    db.exec(`
      create table customer (id integer primary key, name text not null);
      create table "order" (id integer primary key, "customerId" integer not null, year integer not null, price integer not null);
      create table label (id integer primary key, text text not null);
      create table customer_label ("customerId" integer not null, "labelId" integer not null, primary key ("customerId", "labelId"));
      create table line_data (n integer not null, "customerId" integer, year integer not null);
      create table node_data (id integer not null, "bossId" integer);
      ${data}
    `);
    db.close();
  });

  afterAll(() => rmSync(dirname(path), { recursive: true, force: true }));

  describeIncludesFromAView('SQLite', (loading): OpenDb => {
    const db = sqlite({ contract: contractOf(loading), path, verifyContractSignature: false });
    // The same models, declared for another target.
    const modelsOf = (orm: unknown) => orm as Models;
    return {
      models: modelsOf(db.orm),
      inTransaction: (run) => db.transaction((tx) => run(modelsOf(tx.orm))),
      close: () => db.close(),
    };
  });
});
