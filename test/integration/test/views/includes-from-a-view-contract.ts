import { defineContract, postgres18, postgresDriver } from '@internal/postgres/contract-builder';

export const loadings = ['one query', 'one query per relation'] as const;
export type Loading = (typeof loadings)[number];

const oneQueryIncludes: readonly string[] = [
  'db.jsonAgg',
  'db.jsonAggWithoutTruncation',
  'db.outerReferencesInDerivedTables',
];

/** `capabilities`, for one query per relation without those that let the ORM client load includes in one query. */
export const capabilitiesFor = <Key extends string>(
  loading: Loading,
  capabilities: readonly Key[],
): Key[] =>
  capabilities.filter((key) => loading === 'one query' || !oneQueryIncludes.includes(key));

/** Views without a unique key, and `WrongKey`, which states one that isn't unique, related to tables and to each other. */
export const contractOf = (loading: Loading) =>
  defineContract(
    {
      requiredCapabilities: capabilitiesFor(loading, [...postgres18, ...postgresDriver]),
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
