/**
 * What the types say about a model read from a view: the contract `defineContract` infers for it, and what it refuses. A refusal is found from the whole model, in whatever order its stages come.
 */
import type {
  FamilyPackRef,
  GeneratorFunctionCall,
  TargetPackRef,
} from '@internal/framework-components/components';
import { sql } from '@internal/sql-contract/sql-expression';
import { expectTypeOf, test } from 'vitest';
import { createTestSqlNamespace } from '../../../1-core/contract/test/test-support';
import { testTypeLookups } from '../../../1-core/contract/test/test-type-lookups';
import { check, defineContract, field, type ModelLike, model, rel } from '../src/contract-builder';
import type { SqlStageSpec } from '../src/contract-dsl';
import { columnDescriptor } from './helpers/column-descriptor';

const family: FamilyPackRef<'sql'> = {
  kind: 'family',
  id: 'sql',
  familyId: 'sql',
  version: '0.0.1',
};
const target: TargetPackRef<'sql', 'postgres'> & { readonly defaultNamespaceId: 'public' } = {
  kind: 'target',
  id: 'postgres',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
  defaultNamespaceId: 'public',
};
const base = { ...testTypeLookups, family, target, createNamespace: createTestSqlNamespace };

const int = columnDescriptor('pg/int4@1');
const Customer = model('Customer', {
  fields: { id: field.column(int).id(), code: field.column(int).unique() },
});
const fields = { customerId: field.column(int).unique().column('customer_id') };
const Totals = model('Totals', {
  fields: { ...fields, region: field.column(int), year: field.column(int).optional() },
  relations: {
    customer: rel.belongsTo(Customer, { from: 'customerId', to: 'id', optional: true }),
    orders: rel.hasMany('Order', { by: 'customerId' }),
    neighbours: rel.hasMany('Order', { by: 'region', localFields: 'region' }),
  },
})
  .attributes(({ fields: refs, constraints }) => ({
    uniques: [constraints.unique([refs.region, refs.year])],
  }))
  .sql({ view: 'customer_totals', control: 'observed' });
const Order = model('Order', {
  fields: {
    id: field.column(int).id(),
    customerId: field.column(int),
    region: field.column(int),
  },
});

const contract = defineContract({
  ...base,
  models: { Customer, Totals, Order },
});
type Public = (typeof contract)['storage']['namespaces']['public']['entries'];
type Models = (typeof contract)['domain']['namespaces']['public']['models'];

test('the contract has the view beside the tables', () => {
  expectTypeOf<keyof Public['table']>().toEqualTypeOf<'Customer' | 'Order'>();
  expectTypeOf<keyof Public['view']>().toEqualTypeOf<'customer_totals'>();
  type View = Public['view']['customer_totals'];
  expectTypeOf<keyof View['columns']>().toEqualTypeOf<'customer_id' | 'region' | 'year'>();
  expectTypeOf<View['columns']['year']['nullable']>().toEqualTypeOf<true>();
  expectTypeOf<View['control']>().toEqualTypeOf<'observed'>();
  expectTypeOf<View['uniqueKeys'][number]['columns']>().toEqualTypeOf<
    readonly ['customer_id'] | readonly ('region' | 'year')[]
  >();
  expectTypeOf<View>().not.toHaveProperty('uniques');
});

test('the model says that it is read from the view', () => {
  expectTypeOf<Models['Totals']['storage']['view']>().toEqualTypeOf<'customer_totals'>();
  expectTypeOf<Models['Totals']['storage']>().not.toHaveProperty('table');
  expectTypeOf<Models['Customer']['storage']['table']>().toEqualTypeOf<'Customer'>();
  expectTypeOf<Models['Customer']['storage']>().not.toHaveProperty('view');
});

test('a contract without a view has no entries of the kind', () => {
  const tables = defineContract({ ...base, models: { Customer } });
  type Entries = (typeof tables)['storage']['namespaces']['public']['entries'];
  expectTypeOf<Entries>().not.toHaveProperty('view');
});

test('a relation joins on the fields it states, or on the unique key of the view', () => {
  type Relations = Models['Totals']['relations'];
  expectTypeOf<Relations['customer']['nullable']>().toEqualTypeOf<true>();
  expectTypeOf<Relations['neighbours']['on']['localFields']>().toEqualTypeOf<readonly ['region']>();
  const single = defineContract({
    ...base,
    models: {
      Order,
      Totals: model('Totals', {
        fields,
        relations: { orders: rel.hasMany('Order', { by: 'customerId' }) },
      }).sql({ view: 'customer_totals' }),
    },
  });
  type Single = (typeof single)['domain']['namespaces']['public']['models']['Totals'];
  expectTypeOf<Single['relations']['orders']['on']['localFields']>().toEqualTypeOf<
    readonly ['customerId']
  >();
});

test('a many-to-many relation names the columns of the target it states', () => {
  const Link = model('Link', { fields: { a: field.column(int), b: field.column(int) } });
  const Plain = model('Totals', { fields }).sql({ view: 'customer_totals' });
  const linked = defineContract({
    ...base,
    models: {
      Link,
      Totals: Plain,
      Customer: Customer.relations({
        totals: rel.manyToMany(Plain, {
          through: Link,
          from: 'a',
          to: 'b',
          localFields: 'code',
          targetFields: 'customerId',
        }),
      }),
    },
  });
  type Relation =
    (typeof linked)['domain']['namespaces']['public']['models']['Customer']['relations']['totals'];
  expectTypeOf<Relation['on']['localFields']>().toEqualTypeOf<readonly ['code']>();
  expectTypeOf<Relation['through']['targetColumns']>().toEqualTypeOf<readonly ['customer_id']>();
  // @ts-expect-error `targetFields` names fields of the target
  rel.manyToMany(Plain, { through: Link, from: 'a', to: 'b', targetFields: 'nope' });
});

test('an option that is left out leaves the primary key, and a value known only as a string is no key', () => {
  const Tag = model('Tag', { fields: { id: field.column(int).id(), label: field.column(int) } });
  const Link = model('Link', { fields: { a: field.column(int), b: field.column(int) } });
  const link = { through: Link, from: 'a', to: 'b' } as const;
  const options = { by: 'customerId', localFields: 'code' };
  const built = defineContract({
    ...base,
    models: {
      Tag,
      Link,
      Order,
      Customer: Customer.relations({
        onlyLocal: rel.manyToMany(Tag, { ...link, localFields: 'code' }),
        onlyTarget: rel.manyToMany(Tag, { ...link, targetFields: 'label' }),
        widened: rel.hasMany('Order', options),
      }),
    },
  });
  type Relations =
    (typeof built)['domain']['namespaces']['public']['models']['Customer']['relations'];
  expectTypeOf<Relations['onlyLocal']['through']['targetColumns']>().toEqualTypeOf<
    readonly ['id']
  >();
  expectTypeOf<Relations['onlyTarget']['on']['localFields']>().toEqualTypeOf<readonly ['id']>();
  expectTypeOf<Relations['widened']['on']['localFields']>().toEqualTypeOf<readonly [string]>();
});

test('an option that may be undefined gives the stated fields or the default ones', () => {
  const Tag = model('Tag', { fields: { id: field.column(int).id(), label: field.column(int) } });
  const Link = model('Link', { fields: { a: field.column(int), b: field.column(int) } });
  const stated = Math.random() > 0.5;
  const built = defineContract({
    ...base,
    models: {
      Tag,
      Link,
      Order,
      Customer: Customer.relations({
        many: rel.hasMany('Order', { by: 'customerId', localFields: stated ? 'code' : undefined }),
        one: rel.hasOne('Order', { by: 'customerId', localFields: stated ? 'code' : undefined }),
        none: rel.hasMany('Order', { by: 'customerId', localFields: undefined }),
        tags: rel.manyToMany(Tag, {
          through: Link,
          from: 'a',
          to: 'b',
          localFields: stated ? 'code' : undefined,
          targetFields: stated ? 'label' : undefined,
        }),
      }),
    },
  });
  type Relations =
    (typeof built)['domain']['namespaces']['public']['models']['Customer']['relations'];
  type Either = readonly ['code'] | readonly ['id'];
  expectTypeOf<Relations['many']['on']['localFields']>().toEqualTypeOf<Either>();
  expectTypeOf<Relations['one']['on']['localFields']>().toEqualTypeOf<Either>();
  expectTypeOf<Relations['none']['on']['localFields']>().toEqualTypeOf<readonly ['id']>();
  expectTypeOf<Relations['tags']['on']['localFields']>().toEqualTypeOf<Either>();
  expectTypeOf<Relations['tags']['through']['targetColumns']>().toEqualTypeOf<
    readonly ['label'] | readonly ['id']
  >();
});

const accept = (models: Record<string, ModelLike>) => models;
const view = { view: 'customer_totals' } as const;
const plain = model('Totals', { fields });

test('a model says what a view may not state', () => {
  accept({ Totals, plain: plain.sql(view), observed: plain.sql(() => ({ ...view })) });

  type Refusals<T extends { readonly __viewRefusals: unknown }> = T['__viewRefusals'];
  const both = plain.sql({ ...view, table: 'totals' });
  // @ts-expect-error a table and a view
  accept({ both });
  expectTypeOf<
    Refusals<typeof both>
  >().toEqualTypeOf<'Error: a model is stored in a table or read from a view. Give .sql() either `table` or `view`'>();

  const indexes = plain.sql(({ cols, constraints }) => ({
    ...view,
    indexes: [constraints.index([cols.customerId])],
  }));
  // @ts-expect-error indexes
  accept({ indexes });

  const checks = plain.sql({ ...view, checks: [check({ name: 'c', expression: sql`true` })] });
  // @ts-expect-error checks
  accept({ checks });

  const foreignKeys = plain.sql(({ cols, constraints }) => ({
    ...view,
    foreignKeys: [constraints.foreignKey(cols.customerId, Customer.refs.id)],
  }));
  // @ts-expect-error foreign keys
  accept({ foreignKeys });

  const managed = plain.sql({ ...view, control: 'managed' });
  // @ts-expect-error a policy under which Prisma changes the view
  accept({ managed });

  const unknown = plain.sql({ ...view, materialized: true });
  // @ts-expect-error a property nobody allows
  accept({ unknown });
});

test('a field says what a view may not state', () => {
  const id = model('Totals', { fields: { a: field.column(int).id() } }).sql(view);
  // @ts-expect-error an id
  accept({ id });
  expectTypeOf(
    id.__viewRefusals,
  ).toEqualTypeOf<'Error: the field "a" has .id(), and a view has no primary key. If it identifies a row, write .unique()'>();

  const withDefault = model('Totals', { fields: { a: field.column(int).default(1) } }).sql(view);
  // @ts-expect-error a default
  accept({ withDefault });

  const call = {} as GeneratorFunctionCall;
  const onCreate = model('Totals', { fields: { a: field.column(int).onCreate(call) } }).sql(view);
  // @ts-expect-error a generated value
  accept({ onCreate });
  const onUpdate = model('Totals', { fields: { a: field.column(int).onUpdate(call) } }).sql(view);
  // @ts-expect-error a generated value
  accept({ onUpdate });

  const named = model('Totals', { fields: { a: field.column(int).unique({ name: 'k' }) } });
  // @ts-expect-error a name for a constraint the view does not have
  accept({ named: named.sql(view) });
  accept({ named: named.sql({ table: 'totals' }) });
});

test('the other stages say what a view may not state, before and after .sql()', () => {
  const id = plain.attributes(({ fields: refs, constraints }) => ({
    id: constraints.id([refs.customerId]),
  }));
  // @ts-expect-error an id in .attributes()
  accept({ id: id.sql(view) });
  const later = plain.sql(view).attributes(({ fields: refs, constraints }) => ({
    id: constraints.id([refs.customerId]),
  }));
  // @ts-expect-error an id in .attributes() after .sql()
  accept({ later });
  const named = plain.sql(view).attributes(({ fields: refs, constraints }) => ({
    uniques: [constraints.unique([refs.customerId], { name: 'k' })],
  }));
  // @ts-expect-error a named unique key
  accept({ named });
  const foreignKey = plain.sql(view).relations({
    customer: rel
      .belongsTo(Customer, { from: 'customerId', to: 'id' })
      .sql({ fk: { onDelete: 'cascade' } }),
  });
  // @ts-expect-error a foreign key
  accept({ foreignKey });
});

test('a part of the model says what it does not know', () => {
  const attribute = plain.sql(view).attributes(({ fields: refs, constraints }) => ({
    uniques: [constraints.unique([refs.customerId])],
    checks: ['a'],
  }));
  // @ts-expect-error an attribute nobody allows
  accept({ attribute });
  const relation = plain.sql(view).relations({
    customer: rel
      .belongsTo(Customer, { from: 'customerId', to: 'id' })
      .sql({ index: true } as { index: boolean; fk?: never }),
  });
  // @ts-expect-error an option nobody allows
  accept({ relation });
});

test('a stage that may name a view or not is refused, and one that says nothing is a table', () => {
  const either = plain.sql(Math.random() > 0.5 ? { view: 'a' } : { table: 'b' });
  // @ts-expect-error it depends on a value
  accept({ either });

  accept({ wide: plain.sql({} as SqlStageSpec) });
  accept({ general: plain.sql({} as unknown as { table: string }) });
});
