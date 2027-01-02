import type {
  MigrationSubject,
  ResolvedMigrationStatement,
} from '@internal/framework-components/control';
import { workspaceMigrationModule } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import type { PlannerProducedMongoMigration } from '../src/core/migrations/planner-produced-migration';
import {
  type CollectionSpec,
  contract,
  type FieldTypeSpec,
  type ModelSpec,
  NS,
  plan,
  planned,
  refusal,
  renameField,
  schemaCollection,
} from './mongo-statement-fixtures';

const STRING: FieldTypeSpec = { codecId: 'mongo/string@1' };
const OBJECT_ID: FieldTypeSpec = { codecId: 'mongo/objectId@1' };

function voField(valueObject: string, extra: Partial<FieldTypeSpec> = {}): FieldTypeSpec {
  return { codecId: '', valueObject, ...extra };
}

const renameAddressField = (from: string, to: string): ResolvedMigrationStatement => ({
  kind: 'rename',
  entity: 'valueObjectField',
  from: { namespaceId: NS, valueObject: 'Address', field: from },
  to: { namespaceId: NS, valueObject: 'Address', field: to },
});

const addressFieldSubject = (field: string): MigrationSubject => ({
  kind: 'valueObjectField',
  namespaceId: NS,
  valueObject: 'Address',
  field,
});

/** Users holding addresses as a list; `address` gives the fields of `Address`. */
function users(
  seed: string,
  address: Record<string, FieldTypeSpec>,
  collection: CollectionSpec = {},
  models: Readonly<Record<string, ModelSpec>> = {},
) {
  return contract(
    seed,
    {
      User: {
        collection: 'users',
        fields: ['_id', 'addresses'],
        types: { _id: OBJECT_ID, addresses: voField('Address', { many: true }) },
      },
      ...models,
    },
    { users: collection },
    { Address: address },
  );
}

const live = [schemaCollection('users')];

/** The stored key calls of the plan's migration.ts, without white space. */
function rendered(result: ReturnType<typeof plan>): readonly string[] {
  if (result.kind !== 'success') throw new Error(JSON.stringify(result.conflicts, null, 2));
  const source = (result.plan as PlannerProducedMongoMigration)
    .renderTypeScript(workspaceMigrationModule.mongo)
    .replace(/\s+/g, '')
    .replace(/,\}/g, '}');
  return source.match(/(?:rename|remove)StoredKey\(\{[^)]*\}\)/g) ?? [];
}

describe('MongoMigrationPlanner, a field of a value object', () => {
  it('renames the key wherever the value object is stored, in a list', () => {
    const result = plan({
      from: users('from', { street: STRING }),
      to: users('to', { line1: STRING }),
      schema: live,
      statements: [renameAddressField('street', 'line1')],
    });
    expect({ ...planned(result), rendered: rendered(result) }).toEqual({
      labels: [
        'Rename key "street" to "line1" at path "$[*]" in field addresses of collection users',
      ],
      classes: ['widening'],
      applied: [[0]],
      dataLoss: [],
      rendered: [
        'renameStoredKey({collection:"users",field:"addresses",path:"$[*].street",to:"line1"})',
      ],
    });
  });

  it('removes the key of a removed field, as a data loss of the value object field', () => {
    const result = plan({
      from: users('from', { street: STRING, zip: STRING }),
      to: users('to', { zip: STRING }),
      schema: live,
    });
    expect({ ...planned(result), rendered: rendered(result) }).toEqual({
      labels: ['Remove key "street" at path "$[*]" in field addresses of collection users'],
      classes: ['destructive'],
      applied: [],
      dataLoss: [
        {
          operationIndex: 0,
          subject: addressFieldSubject('street'),
          loss: 'drop',
          label: 'Remove key "street" at path "$[*]" in field addresses of collection users',
        },
      ],
      rendered: ['removeStoredKey({collection:"users",field:"addresses",path:"$[*].street"})'],
    });
  });

  it('rewrites a value object held directly, under a mapped name, and nested two deep', () => {
    const holders = (seed: string, address: Record<string, FieldTypeSpec>) =>
      contract(
        seed,
        {
          User: {
            collection: 'users',
            fields: ['_id', 'home', 'company'],
            storedAs: { home: 'home_address' },
            types: {
              _id: OBJECT_ID,
              home: voField('Address', { nullable: true }),
              company: voField('Company'),
            },
          },
        },
        { users: {} },
        {
          Address: address,
          Company: { offices: voField('Office', { many: true }) },
          Office: { address: voField('Address') },
        },
      );
    const result = plan({
      from: holders('from', { street: STRING, zip: STRING }),
      to: holders('to', { line1: STRING }),
      schema: live,
      statements: [renameAddressField('street', 'line1')],
    });
    expect(rendered(result)).toEqual([
      'renameStoredKey({collection:"users",field:"home_address",path:"$.street",to:"line1"})',
      'renameStoredKey({collection:"users",field:"company",path:"$.offices[*].address.street",to:"line1"})',
      'removeStoredKey({collection:"users",field:"home_address",path:"$.zip"})',
      'removeStoredKey({collection:"users",field:"company",path:"$.offices[*].address.zip"})',
    ]);
  });

  it("filters a variant's rewrite on its discriminator value", () => {
    const tasks = (seed: string, address: Record<string, FieldTypeSpec>) =>
      contract(
        seed,
        {
          Task: {
            collection: 'tasks',
            fields: ['_id', 'type'],
            types: { _id: OBJECT_ID },
            storedAs: { type: 'kind' },
            discriminator: 'type',
            variants: { Visit: 'visit' },
          },
          Visit: { base: 'Task', fields: ['where'], types: { where: voField('Address') } },
        },
        { tasks: {} },
        { Address: address },
      );
    const result = plan({
      from: tasks('from', { street: STRING }),
      to: tasks('to', { line1: STRING }),
      schema: [schemaCollection('tasks')],
      statements: [renameAddressField('street', 'line1')],
    });
    expect(rendered(result)).toEqual([
      'renameStoredKey({collection:"tasks",field:"where",path:"$.street",to:"line1",filter:{kind:"visit"}})',
    ]);
  });

  it('runs renames, then removals, before the validator change', () => {
    const validator = (key: string) => ({
      bsonType: 'object',
      properties: {
        _id: { bsonType: 'objectId' },
        addresses: {
          bsonType: 'array',
          items: { bsonType: 'object', properties: { [key]: { bsonType: 'string' } } },
        },
      },
    });
    const result = plan({
      from: users('from', { street: STRING, zip: STRING }, { jsonSchema: validator('street') }),
      to: users('to', { line1: STRING }, { jsonSchema: validator('line1') }),
      schema: [schemaCollection('users', { jsonSchema: validator('street') })],
      statements: [renameAddressField('street', 'line1')],
    });
    expect(planned(result).labels).toEqual([
      'Rename key "street" to "line1" at path "$[*]" in field addresses of collection users',
      'Remove key "zip" at path "$[*]" in field addresses of collection users',
      'Update validator on users (changed: addresses)',
    ]);
  });

  it('without an origin contract, removes a key the destination validator no longer declares, named by its storage name', () => {
    const validator = (...keys: string[]) => ({
      bsonType: 'object',
      properties: {
        _id: { bsonType: 'objectId' },
        addresses: {
          bsonType: 'array',
          items: {
            bsonType: 'object',
            properties: Object.fromEntries(keys.map((key) => [key, { bsonType: 'string' }])),
            additionalProperties: false,
          },
        },
      },
      additionalProperties: false,
    });
    const result = plan({
      from: null,
      to: users('to', { zip: STRING }, { jsonSchema: validator('zip') }),
      schema: [schemaCollection('users', { jsonSchema: validator('street', 'zip') })],
    });
    expect({ ...planned(result), rendered: rendered(result) }).toEqual({
      labels: [
        'Remove key "street" at path "$[*]" in field addresses of collection users',
        'Update validator on users (changed: addresses)',
      ],
      classes: ['destructive', 'widening'],
      applied: [],
      dataLoss: [
        {
          operationIndex: 0,
          subject: { kind: 'storage', name: 'users.addresses.street' },
          loss: 'drop',
          label: 'Remove key "street" at path "$[*]" in field addresses of collection users',
        },
      ],
      rendered: ['removeStoredKey({collection:"users",field:"addresses",path:"$[*].street"})'],
    });
  });

  it('without an origin contract, removes a key of an embedded model that the destination validator also accepts as null', () => {
    const closed = (...keys: string[]) => ({
      bsonType: 'object',
      properties: Object.fromEntries(keys.map((key) => [key, { bsonType: 'string' }])),
      additionalProperties: false,
    });
    const orNull = (schema: Record<string, unknown>) => ({
      oneOf: [{ bsonType: 'null' }, schema],
    });
    const validator = (
      home: Record<string, unknown>,
      places: Record<string, unknown>,
      deliveries: Record<string, unknown>,
    ) => ({
      bsonType: 'object',
      properties: { _id: { bsonType: 'objectId' }, home, places, deliveries },
      additionalProperties: false,
    });
    const delivery = (to: Record<string, unknown>) => ({
      bsonType: 'object',
      properties: { to },
      additionalProperties: false,
    });
    const [before, after] = [closed('street', 'zip'), closed('zip')];

    const result = plan({
      from: null,
      to: contract(
        'to',
        { User: { collection: 'users', fields: ['_id'], types: { _id: OBJECT_ID } } },
        {
          users: {
            jsonSchema: validator(
              orNull(after),
              { bsonType: ['null', 'array'], items: after },
              { bsonType: ['null', 'array'], items: delivery(orNull(after)) },
            ),
          },
        },
      ),
      schema: [
        schemaCollection('users', {
          jsonSchema: validator(
            before,
            { bsonType: 'array', items: before },
            { bsonType: 'array', items: delivery(before) },
          ),
        }),
      ],
    });

    expect({ labels: planned(result).labels, rendered: rendered(result) }).toEqual({
      labels: [
        'Remove key "street" at path "$" in field home of collection users',
        'Remove key "street" at path "$[*]" in field places of collection users',
        'Remove key "street" at path "$[*].to" in field deliveries of collection users',
        'Update validator on users (changed: home, places, deliveries)',
      ],
      rendered: [
        'removeStoredKey({collection:"users",field:"home",path:"$.street"})',
        'removeStoredKey({collection:"users",field:"places",path:"$[*].street"})',
        'removeStoredKey({collection:"users",field:"deliveries",path:"$[*].to.street"})',
      ],
    });
  });

  describe('without an origin contract, in a collection that stores several kinds of document', () => {
    const text = { bsonType: 'string' };
    const json = {};
    const wideInt = {
      bsonType: ['int', 'long', 'double'],
      anyOf: [
        { bsonType: 'int' },
        {
          bsonType: ['long', 'double'],
          multipleOf: 1,
          minimum: -2147483648,
          maximum: 2147483647,
        },
      ],
    };
    const objectOf = (properties: Record<string, unknown>) => ({
      bsonType: 'object',
      properties,
      additionalProperties: false,
    });
    const object = (...keys: string[]) =>
      objectOf(Object.fromEntries(keys.map((key) => [key, text])));
    const listOf = (items: unknown) => ({ bsonType: 'array', items });
    const nullable = (schema: unknown) => ({ oneOf: [{ bsonType: 'null' }, schema] });
    const root = (properties: Record<string, unknown>) =>
      objectOf({ _id: { bsonType: 'objectId' }, ...properties });
    const anyOf = (...schemas: Record<string, unknown>[]) => ({
      bsonType: 'object',
      anyOf: schemas,
    });
    const roots = (...homes: unknown[]) => anyOf(...homes.map((home) => root({ home })));
    const note = root({ note: text });
    /** The validator of a model with one variant per entry, which gives the schema of its `home`; `undefined` for a variant without one. */
    const variants = (homes: Record<string, unknown>, discriminator = 'kind') => ({
      bsonType: 'object',
      properties: { _id: { bsonType: 'objectId' }, [discriminator]: text },
      oneOf: Object.entries(homes).map(([value, home]) => ({
        properties: {
          _id: { bsonType: 'objectId' },
          [discriminator]: { enum: [value] },
          ...(home === undefined ? {} : { home }),
        },
        additionalProperties: false,
      })),
    });
    const removals = (before: Record<string, unknown>, after: Record<string, unknown>) =>
      planned(
        plan({
          from: null,
          to: contract('to', {}, { tasks: { jsonSchema: after } }),
          schema: [schemaCollection('tasks', { jsonSchema: before })],
        }),
      ).dataLoss.map(({ subject }) => subject);
    const city = { kind: 'storage', name: 'tasks.home.city' };
    type Case = [string, Record<string, unknown>, Record<string, unknown>];

    it.each<Case>([
      [
        'another variant accepts any value there',
        variants({ bug: object('street', 'city'), story: json }),
        variants({ bug: object('street'), story: json }),
      ],
      [
        'another variant accepts any object there',
        variants({ bug: object('street', 'city'), story: nullable({ bsonType: 'object' }) }),
        variants({ bug: object('street'), story: nullable({ bsonType: 'object' }) }),
      ],
      [
        'another variant still has the key in its own value object',
        variants({ bug: object('street', 'city'), story: object('city', 'zip') }),
        variants({ bug: object('street'), story: object('city', 'zip') }),
      ],
      [
        'another variant accepted any value there before',
        variants({ bug: object('street', 'city'), story: json }),
        variants({ bug: object('street'), story: object('street') }),
      ],
      [
        'the new contract has no such variant any more',
        variants({ bug: object('street', 'city'), story: object('street', 'city') }),
        variants({ bug: object('street') }),
      ],
      [
        'another root model accepts any value there',
        roots(object('street', 'city'), json),
        roots(object('street'), json),
      ],
      [
        'another root model that had the key is removed',
        roots(object('street', 'city'), object('street', 'city')),
        root({ home: object('street') }),
      ],
      [
        'one of several root models is removed',
        roots(object('street', 'city'), object('street', 'city'), text),
        roots(object('street'), text),
      ],
      [
        'another variant holds a string there, or a list of any values',
        variants({ bug: object('street', 'city'), story: text, epic: listOf(json) }),
        variants({ bug: object('street'), story: text, epic: listOf(json) }),
      ],
      [
        'a new variant accepts any value there',
        variants({ bug: object('street', 'city') }),
        variants({ bug: object('street'), story: json }),
      ],
      [
        'a root model is new',
        roots(object('street', 'city'), object('zip', 'city')),
        roots(object('street'), object('zip'), text),
      ],
      [
        'a variant is removed beside another root model',
        anyOf(variants({ bug: object('street', 'city'), story: object('street', 'city') }), note),
        anyOf(variants({ bug: object('street') }), note),
      ],
      [
        'another root model that had the key is replaced by one without the field',
        anyOf(root({ home: object('street', 'city') }), root({ home: object('street', 'city') })),
        anyOf(root({ home: object('street') }), note),
      ],
      [
        'a root model changes its position and accepts any value there',
        roots(object('street', 'city'), object('street')),
        roots(object('street'), json),
      ],
      [
        'the model gets its first variants',
        root({ home: object('street', 'city') }),
        variants({ bug: object('street'), story: undefined }),
      ],
      [
        'another variant loses the whole field',
        variants({ bug: object('street', 'city'), story: object('street', 'city') }),
        variants({ bug: object('street'), story: undefined }),
      ],
      [
        'the value object accepted other keys before',
        root({ home: { bsonType: 'object', properties: { street: text, city: text } } }),
        root({ home: object('street') }),
      ],
      [
        'the value object accepts other keys now',
        root({ home: object('street', 'city') }),
        root({ home: { bsonType: 'object', properties: { street: text } } }),
      ],
      [
        'the field may also hold any object',
        root({ home: { oneOf: [object('street', 'city'), { bsonType: 'object' }] } }),
        root({ home: { oneOf: [object('street'), { bsonType: 'object' }] } }),
      ],
      [
        'another root model accepts fields it does not name',
        anyOf(root({ home: object('street', 'city') }), { bsonType: 'object', properties: {} }),
        anyOf(root({ home: object('street') }), { bsonType: 'object', properties: {} }),
      ],
      [
        'another variant accepts any value in the list',
        variants({ bug: listOf(object('street', 'city')), story: listOf(json) }),
        variants({ bug: listOf(object('street')), story: listOf(json) }),
      ],
      [
        'another variant accepts any value in place of the nested value object',
        variants({
          bug: objectOf({ place: object('street', 'city') }),
          story: objectOf({ place: json }),
        }),
        variants({ bug: objectOf({ place: object('street') }), story: objectOf({ place: json }) }),
      ],
    ])('offers no removal when %s', (_name, before, after) => {
      expect(removals(before, after)).toEqual([]);
    });

    it.each<Case>([
      [
        'every variant loses the key',
        variants({ bug: object('street', 'city'), story: nullable(object('zip', 'city')) }),
        variants({ bug: object('street'), story: nullable(object('zip')) }),
      ],
      [
        'the other variants never had the key',
        variants({ bug: object('street', 'city'), story: object('zip'), epic: undefined }),
        variants({ bug: object('street'), story: object('zip'), epic: undefined }),
      ],
      [
        'every root model loses the key',
        roots(object('street', 'city'), object('zip', 'city')),
        roots(object('street'), object('zip')),
      ],
      [
        'a new variant does not have the field',
        variants({ bug: object('street', 'city') }),
        variants({ bug: object('street'), story: undefined }),
      ],
      [
        'the model has no variants, and another field accepts any value',
        root({ home: object('street', 'city'), notes: json }),
        root({ home: object('street'), notes: json }),
      ],
      [
        'number fields stand beside it, whose validator has an anyOf',
        root({ home: objectOf({ city: text, floor: wideInt, doors: listOf(wideInt) }) }),
        root({ home: objectOf({ floor: wideInt, doors: listOf(wideInt) }) }),
      ],
      [
        'the number fields beside it get their wider validator in the same plan',
        root({ home: objectOf({ city: text, floor: { bsonType: 'int' } }) }),
        root({ home: objectOf({ floor: wideInt }) }),
      ],
    ])('offers the removal when %s', (_name, before, after) => {
      expect(removals(before, after)).toEqual([city]);
    });

    it.each<Case>([
      [
        'the discriminator field changes',
        variants({ bug: object('street', 'city') }, 'kind'),
        variants({ bug: object('street') }, 'type'),
      ],
      [
        'the model loses its variants',
        variants({ bug: object('street', 'city'), story: object('street', 'city') }),
        root({ home: object('street') }),
      ],
    ])(
      'offers the removal beside that of the old discriminator when %s',
      (_name, before, after) => {
        expect(removals(before, after)).toEqual([{ kind: 'storage', name: 'tasks.kind' }, city]);
      },
    );

    it('offers the removal of a key of a nested value object in a list', () => {
      const places = (...keys: string[]) =>
        root({ home: objectOf({ places: listOf(object(...keys)) }) });
      expect(removals(places('street', 'city'), places('street'))).toEqual([
        { kind: 'storage', name: 'tasks.home.places.city' },
      ]);
    });
  });

  it('without an origin contract, refuses a key removal in a time-series collection', () => {
    const validator = (...keys: string[]) => ({
      bsonType: 'object',
      properties: {
        addresses: {
          bsonType: 'array',
          items: {
            bsonType: 'object',
            properties: Object.fromEntries(keys.map((key) => [key, { bsonType: 'string' }])),
            additionalProperties: false,
          },
        },
      },
      additionalProperties: false,
    });
    expect(
      refusal(
        plan({
          from: null,
          to: users('to', { zip: STRING }, { jsonSchema: validator('zip') }),
          schema: [
            schemaCollection('users', { jsonSchema: validator('street', 'zip'), timeseries: true }),
          ],
        }),
      ),
    ).toEqual([
      {
        kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
        summary:
          'Cannot remove key "street" inside field "addresses" in collection "users": it is a time-series collection',
        why: 'MongoDB updates the documents of a time-series collection only through its metaField, so the key cannot be removed from the documents that hold it. Put the key back in the contract source, as an optional field if new documents leave it out; then run `prisma contract emit`; then run the command again.',
      },
    ]);
  });

  it('refuses a rename in a time-series collection', () => {
    expect(
      refusal(
        plan({
          from: users('from', { street: STRING }),
          to: users('to', { line1: STRING }),
          schema: [schemaCollection('users', { timeseries: true })],
          statements: [renameAddressField('street', 'line1')],
        }),
      ),
    ).toEqual([
      {
        kind: 'MIGRATION.STATEMENT_REFUSED',
        summary:
          'Cannot rename value object field "Address.street" inside field "addresses" in collection "users": it is a time-series collection',
        why: "MongoDB updates the documents of a time-series collection only through its metaField, so the key cannot be renamed in the documents. Put back the key's old name in the contract source; then run `prisma contract emit`; then run the command again.",
      },
    ]);
  });

  it('refuses a removal in a collection another root model shares with no discriminator', () => {
    const shared = (seed: string, address: Record<string, FieldTypeSpec>) =>
      users(
        seed,
        address,
        {},
        {
          Note: {
            collection: 'users',
            fields: ['_id', 'addresses'],
            types: { _id: OBJECT_ID, addresses: { codecId: 'mongo/string@1', many: true } },
          },
        },
      );
    expect(
      refusal(
        plan({
          from: shared('from', { street: STRING, zip: STRING }),
          to: shared('to', { zip: STRING }),
          schema: live,
        }),
      ),
    ).toEqual([
      {
        kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
        summary:
          'Cannot remove value object field "Address.street" inside field "addresses" of model "User" in collection "users": model "Note" stores it in the same collection',
        why: 'Collection "users" stores several models and no discriminator tells their documents apart, so removing the key would remove it from the documents of "Note" too. To keep it in "Note" documents only, move the models to separate collections. Or put the field back in the contract source; then run `prisma contract emit`; then run the command again.',
      },
    ]);
  });

  it('rewrites once a value object two root models of one collection hold the same way', () => {
    const shared = (seed: string, address: Record<string, FieldTypeSpec>) =>
      users(
        seed,
        address,
        {},
        {
          Note: {
            collection: 'users',
            fields: ['_id', 'addresses'],
            types: { _id: OBJECT_ID, addresses: voField('Address', { many: true }) },
          },
        },
      );
    expect(
      rendered(
        plan({
          from: shared('from', { street: STRING }),
          to: shared('to', { line1: STRING }),
          schema: live,
          statements: [renameAddressField('street', 'line1')],
        }),
      ),
    ).toEqual([
      'renameStoredKey({collection:"users",field:"addresses",path:"$[*].street",to:"line1"})',
    ]);
  });

  it('refuses a rename through a value object that contains itself', () => {
    const trees = (seed: string, address: Record<string, FieldTypeSpec>) =>
      contract(
        seed,
        {
          User: {
            collection: 'users',
            fields: ['_id', 'tree'],
            types: { _id: OBJECT_ID, tree: voField('Tree') },
          },
        },
        { users: {} },
        {
          Address: address,
          Tree: { at: voField('Address'), children: voField('Tree', { many: true }) },
        },
      );
    expect(
      refusal(
        plan({
          from: trees('from', { street: STRING }),
          to: trees('to', { line1: STRING }),
          schema: live,
          statements: [renameAddressField('street', 'line1')],
        }),
      ),
    ).toEqual([
      {
        kind: 'MIGRATION.STATEMENT_REFUSED',
        summary:
          'Cannot rename value object field "Address.street" to "Address.line1": field "tree" of collection "users" holds it inside "Tree", which contains itself, so the documents can hold it at any depth',
        why: 'The plan rewrites a key at every path from a field to its objects, and a type that contains itself has no last path. Rewrite field "tree" of collection "users" yourself, in a dataTransform operation of the migration.ts that migration plan writes or in mongosh. Or in the contract source, give value object field "Address.street" its stored name "street" again, or put the field back and leave out this statement; then run `prisma contract emit`; then run the command again.',
      },
    ]);
  });

  it('refuses a rename in a collection whose control policy is not managed', () => {
    expect(
      refusal(
        plan({
          from: users('from', { street: STRING }, { control: 'tolerated' }),
          to: users('to', { line1: STRING }, { control: 'tolerated' }),
          schema: live,
          statements: [renameAddressField('street', 'line1')],
        }),
      ),
    ).toEqual([
      {
        kind: 'MIGRATION.STATEMENT_REFUSED',
        summary:
          'Cannot rename value object field "Address.street" to "Address.line1": collection "users" has control policy "tolerated"',
        why: 'Statements rename only collections, and fields of collections, whose control policy is "managed". Make the change in the database yourself and leave out this statement.',
      },
    ]);
  });

  it('refuses a rename to a key MongoDB cannot write', () => {
    expect(
      refusal(
        plan({
          from: users('from', { street: STRING }),
          to: users('to', { $line: STRING }),
          schema: live,
          statements: [renameAddressField('street', '$line')],
        }),
      ),
    ).toEqual([
      {
        kind: 'MIGRATION.STATEMENT_REFUSED',
        summary:
          'Cannot rename value object field "Address.street" to "Address.$line": the stored name "$line" cannot be written',
        why: 'MongoDB reads a name starting with "$" as an operator. In the contract source, give the field, with @map, a stored name without "." that does not start with "$"; then run `prisma contract emit`; then run the command again. Or in the contract source, give value object field "Address.street" its stored name "street" again, or put the field back and leave out this statement; then run `prisma contract emit`; then run the command again.',
      },
    ]);
  });
});

describe('MongoMigrationPlanner, a field of an embedded model', () => {
  const orders = (seed: string, line: Record<string, FieldTypeSpec>, storedAs = {}) =>
    contract(
      seed,
      {
        Order: {
          collection: 'orders',
          fields: ['_id'],
          types: { _id: OBJECT_ID },
          embeds: { lines: { field: 'lines', model: 'Line' } },
        },
        Line: { owner: 'Order', fields: Object.keys(line), types: line, storedAs },
      },
      { orders: {} },
    );
  const liveOrders = [schemaCollection('orders')];

  it('renames the key in every element of a one-to-many embed', () => {
    const result = plan({
      from: orders('from', { sku: STRING }),
      to: orders('to', { code: STRING }),
      schema: liveOrders,
      statements: [renameField('Line', 'sku', 'Line', 'code')],
    });
    expect({ applied: planned(result).applied, rendered: rendered(result) }).toEqual({
      applied: [[0]],
      rendered: ['renameStoredKey({collection:"orders",field:"lines",path:"$[*].sku",to:"code"})'],
    });
  });

  it('rewrites a value object field inside the elements of a one-to-many embed', () => {
    const withAddress = (seed: string, address: Record<string, FieldTypeSpec>) =>
      contract(
        seed,
        {
          Order: {
            collection: 'orders',
            fields: ['_id'],
            types: { _id: OBJECT_ID },
            embeds: { lines: { field: 'lines', model: 'Line' } },
          },
          Line: { owner: 'Order', fields: ['to'], types: { to: voField('Address') } },
        },
        { orders: {} },
        { Address: address },
      );
    expect(
      rendered(
        plan({
          from: withAddress('from', { street: STRING, zip: STRING }),
          to: withAddress('to', { line1: STRING }),
          schema: liveOrders,
          statements: [renameAddressField('street', 'line1')],
        }),
      ),
    ).toEqual([
      'renameStoredKey({collection:"orders",field:"lines",path:"$[*].to.street",to:"line1"})',
      'removeStoredKey({collection:"orders",field:"lines",path:"$[*].to.zip"})',
    ]);
  });

  it('plans nothing for a rename whose stored name does not change', () => {
    expect(
      planned(
        plan({
          from: orders('from', { sku: STRING }),
          to: orders('to', { code: STRING }, { code: 'sku' }),
          schema: liveOrders,
          statements: [renameField('Line', 'sku', 'Line', 'code')],
        }),
      ),
    ).toEqual({ labels: [], classes: [], applied: [[]], dataLoss: [] });
  });

  it('removes the key of a removed field, as a data loss of the field', () => {
    const result = plan({
      from: orders('from', { sku: STRING, note: STRING }),
      to: orders('to', { sku: STRING }),
      schema: liveOrders,
    });
    expect({ dataLoss: planned(result).dataLoss, rendered: rendered(result) }).toEqual({
      dataLoss: [
        {
          operationIndex: 0,
          subject: { kind: 'field', namespaceId: NS, model: 'Line', field: 'note' },
          loss: 'drop',
          label: 'Remove key "note" at path "$[*]" in field lines of collection orders',
        },
      ],
      rendered: ['removeStoredKey({collection:"orders",field:"lines",path:"$[*].note"})'],
    });
  });
});

describe('MongoMigrationPlanner, keys inside fields: order, policies, names and nesting', () => {
  it('renames an outer key before a key inside it, whatever order the value objects are declared in', () => {
    const holders = (seed: string, hq: string, street: string) =>
      contract(
        seed,
        {
          User: {
            collection: 'users',
            fields: ['_id', 'company'],
            types: { _id: OBJECT_ID, company: voField('Company') },
          },
        },
        { users: {} },
        { Address: { [street]: STRING }, Company: { [hq]: voField('Address') } },
      );
    expect(
      rendered(
        plan({
          from: holders('from', 'hq', 'street'),
          to: holders('to', 'head', 'line1'),
          schema: live,
          statements: [
            renameAddressField('street', 'line1'),
            {
              kind: 'rename',
              entity: 'valueObjectField',
              from: { namespaceId: NS, valueObject: 'Company', field: 'hq' },
              to: { namespaceId: NS, valueObject: 'Company', field: 'head' },
            },
          ],
        }),
      ),
    ).toEqual([
      'renameStoredKey({collection:"users",field:"company",path:"$.hq",to:"head"})',
      'renameStoredKey({collection:"users",field:"company",path:"$.head.street",to:"line1"})',
    ]);
  });

  it('leaves out a removal in a collection whose control policy is not managed', () => {
    expect(
      planned(
        plan({
          from: users('from', { street: STRING, zip: STRING }, { control: 'tolerated' }),
          to: users('to', { street: STRING }, { control: 'tolerated' }),
          schema: live,
        }),
      ),
    ).toEqual({ labels: [], classes: [], applied: [], dataLoss: [] });
  });

  it('refuses a rename below a stored name MongoDB cannot rewrite', () => {
    const dotted = (seed: string, address: Record<string, FieldTypeSpec>) =>
      contract(
        seed,
        {
          User: {
            collection: 'users',
            fields: ['_id', 'home'],
            storedAs: { home: 'home.address' },
            types: { _id: OBJECT_ID, home: voField('Address') },
          },
        },
        { users: {} },
        { Address: address },
      );
    expect(
      refusal(
        plan({
          from: dotted('from', { street: STRING }),
          to: dotted('to', { line1: STRING }),
          schema: live,
          statements: [renameAddressField('street', 'line1')],
        }),
      ),
    ).toEqual([
      {
        kind: 'MIGRATION.STATEMENT_REFUSED',
        summary:
          'Cannot rename value object field "Address.street" to "Address.line1": the stored name "home.address" cannot be rewritten',
        why: 'MongoDB reads a name containing "." as a path into embedded documents, so the plan cannot rewrite the key. In the contract source, give value object field "Address.street" its stored name "street" again, or put the field back and leave out this statement; then run `prisma contract emit`; then run the command again.',
      },
    ]);
  });

  const orders = (seed: string, part: Record<string, FieldTypeSpec>, storedAs = {}) =>
    contract(
      seed,
      {
        Order: {
          collection: 'orders',
          fields: ['_id'],
          types: { _id: OBJECT_ID },
          embeds: { lines: { field: 'lines', model: 'Line' } },
        },
        Line: {
          owner: 'Order',
          fields: ['name'],
          embeds: { parts: { field: 'parts', model: 'Part' } },
        },
        Part: { owner: 'Line', fields: Object.keys(part), types: part, storedAs },
      },
      { orders: {} },
    );

  it('renames a key of an embedded model inside an embedded model', () => {
    expect(
      rendered(
        plan({
          from: orders('from', { sku: STRING }),
          to: orders('to', { code: STRING }),
          schema: [schemaCollection('orders')],
          statements: [renameField('Part', 'sku', 'Part', 'code')],
        }),
      ),
    ).toEqual([
      'renameStoredKey({collection:"orders",field:"lines",path:"$[*].parts[*].sku",to:"code"})',
    ]);
  });

  it('renames the mapped stored name of an embedded model field when the mapping changes', () => {
    expect(
      rendered(
        plan({
          from: orders('from', { sku: STRING }, { sku: 's' }),
          to: orders('to', { code: STRING }, { code: 'c' }),
          schema: [schemaCollection('orders')],
          statements: [renameField('Part', 'sku', 'Part', 'code')],
        }),
      ),
    ).toEqual([
      'renameStoredKey({collection:"orders",field:"lines",path:"$[*].parts[*].s",to:"c"})',
    ]);
  });
});
