import { MongoCollection } from '@internal/mongo-contract';
import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import { mongoTargetDescriptor } from '@internal/target-mongo/control';
import { collMod } from '@internal/target-mongo/migration';
import { timeouts } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { contract, useStatementsDatabase } from './runner-statements-fixtures';

const live = useStatementsDatabase('runner_validator_pairing_test');

const CODEC = { string: 'mongo/string@1', int: 'mongo/int32@1' };
type Types = Readonly<Record<string, keyof typeof CODEC>>;

function schemaOf(types: Types) {
  return {
    bsonType: 'object',
    required: ['_id', ...Object.keys(types)],
    properties: {
      _id: { bsonType: 'objectId' },
      ...Object.fromEntries(
        Object.entries(types).map(([field, bsonType]) => [field, { bsonType }]),
      ),
    },
    additionalProperties: false,
  };
}

function items(storageHash: string, models: Readonly<Record<string, Types>>) {
  const jsonSchema = {
    bsonType: 'object',
    anyOf: Object.keys(models)
      .sort()
      .map((name) => schemaOf(models[name] ?? {})),
  };
  const specs = Object.fromEntries(
    Object.entries(models).map(([name, types]) => [
      name,
      {
        collection: 'items',
        fields: Object.keys(types),
        codecs: Object.fromEntries(
          Object.entries(types).map(([field, type]) => [field, CODEC[type]]),
        ),
      },
    ]),
  );
  return contract(storageHash, specs, {
    items: new MongoCollection({
      validator: { jsonSchema, validationLevel: 'strict', validationAction: 'error' },
    }),
  });
}

async function createItems(from: ReturnType<typeof items>, documents: readonly object[]) {
  const validator = from.storage.namespaces['unbound']?.entries.collection?.['items']?.validator;
  await live.db().createCollection('items', { validator: { $jsonSchema: validator?.jsonSchema } });
  await live
    .db()
    .collection('items')
    .insertMany(documents.map((document) => ({ ...document })));
}

const WITHOUT_ORIGIN = { initSignature: true, withoutOriginContract: true };

describe('a plan without the origin contract, in a collection two root models share', () => {
  const member: Types = { name: 'string', level: 'int' };
  const ticket: Types = { title: 'string', level: 'string' };
  const documents = [
    { name: 'Ada', level: 3 },
    { title: 'Fix it', level: '7' },
  ];

  it(
    'applies a new model beside a renamed one, and casts the documents of neither',
    async () => {
      const from = items('from', { Member: member, Ticket: ticket });
      const to = items('to', { Member: member, Issue: ticket, Audit: { at: 'string' } });
      await createItems(from, documents);

      const { planned, result } = await live.planAndRun(from, to, [], [], WITHOUT_ORIGIN);

      expect({
        ok: result.ok,
        labels: planned.plan.operations.map((operation) => Reflect.get(operation, 'label')),
        documents: await live.documents('items'),
        next: await live.furtherPlanLabels(to),
      }).toEqual({
        ok: true,
        labels: ['Update validator on items (added: at)'],
        documents,
        next: [],
      });
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'plans nothing for a rename that only changes the order of the models',
    async () => {
      const from = items('from', { Member: member, Ticket: ticket });
      await createItems(from, documents);

      const { planned, result } = await live.planAndRun(
        from,
        items('to', { Member: member, Issue: ticket }),
        [],
        [],
        WITHOUT_ORIGIN,
      );

      expect({ ok: result.ok, operations: planned.plan.operations.length }).toEqual({
        ok: true,
        operations: 0,
      });
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    "leaves a removed model's documents alone and stops at the document check, naming the field",
    async () => {
      const from = items('from', { Member: member, Ticket: ticket });
      const to = items('to', { Member: member, Audit: { at: 'string' } });
      await createItems(from, documents);

      const { result } = await live.planAndRun(from, to, [], [], WITHOUT_ORIGIN);

      if (result.ok) throw new Error('Expected the validator change to stop at its document check');
      expect({
        why: result.failure.why?.includes('"title", a field the new validator does not name'),
        documents: await live.documents('items'),
      }).toEqual({ why: true, documents });
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'applies a type change once the documents fit, though two models shared the collection',
    async () => {
      const from = items('from', { Member: member, Ticket: ticket });
      const to = items('to', { Member: { name: 'string', level: 'string' }, Ticket: ticket });
      await createItems(from, [{ title: 'Fix it', level: '7' }]);

      const { result } = await live.planAndRun(from, to, [], [], WITHOUT_ORIGIN);

      expect(result.ok).toBe(true);
    },
    timeouts.spinUpMongoMemoryServer,
  );
});

describe('a plan without the saved contract, and the documents of the other model or variant', () => {
  const STRING = { bsonType: 'string' };
  const closed = (properties: Record<string, object>) => ({
    bsonType: 'object',
    required: ['_id', ...Object.keys(properties)],
    properties: { _id: { bsonType: 'objectId' }, ...properties },
    additionalProperties: false,
  });
  const tasks = (variants: Readonly<Record<string, Record<string, object>>>) => {
    const { properties } = closed({ type: STRING });
    return {
      bsonType: 'object',
      required: ['_id', 'type'],
      properties,
      oneOf: Object.entries(variants).map(([variant, own]) => ({
        required: ['type', ...Object.keys(own)],
        properties: { ...properties, type: { enum: [variant] }, ...own },
        additionalProperties: false,
      })),
    };
  };
  const ofSchema = (
    storageHash: string,
    models: Parameters<typeof contract>[1],
    jsonSchema: Record<string, unknown>,
  ) =>
    contract(storageHash, models, {
      items: new MongoCollection({
        validator: { jsonSchema, validationLevel: 'strict', validationAction: 'error' },
      }),
    });
  const change = async (
    from: ReturnType<typeof items>,
    to: ReturnType<typeof items>,
    documents: readonly object[],
  ) => {
    await createItems(from, documents);
    const { planned, result } = await live.planAndRun(
      from,
      to,
      [],
      [mongoTargetDescriptor],
      WITHOUT_ORIGIN,
    );
    return {
      ok: result.ok,
      asks: (planned.plan.operations as readonly AnyMongoMigrationOperation[])
        .map(({ id }) => id)
        .filter((id) => /unset|remove/.test(id)),
      warned: (planned.warnings ?? []).map(({ summary }) => summary.match(/"(.*?)"/)?.[1]),
      documents: await live.documents('items'),
    };
  };

  it(
    'writes a new field into no document of a removed model that had the same fields',
    async () => {
      const name = { name: 'string' } as const;
      const documents = [{ name: 'user' }, { name: 'person' }];

      expect(
        await change(
          items('from', { Person: name, User: name }),
          items('to', { User: { ...name, plan: 'string' } }),
          documents,
        ),
      ).toEqual({ ok: false, asks: [], warned: ['User.plan'], documents });
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'removes no key inside a field in a collection of several models',
    async () => {
      const home = (...fields: readonly string[]) => ({
        home: {
          bsonType: 'object',
          properties: Object.fromEntries(fields.map((field) => [field, STRING])),
          additionalProperties: false,
        },
      });
      const models = (hash: string, ...fields: readonly string[]) =>
        ofSchema(
          hash,
          {
            Member: { collection: 'items', fields: ['_id', 'home'] },
            Ticket: { collection: 'items', fields: ['_id', 'title'] },
          },
          { bsonType: 'object', anyOf: [closed(home(...fields)), closed({ title: STRING })] },
        );
      const documents = [{ home: { street: 'a', city: 'Oslo' } }, { title: 't' }];

      expect(
        await change(models('from', 'street', 'city'), models('to', 'street'), documents),
      ).toEqual({ ok: false, asks: [], warned: [], documents });
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'removes no key that another variant may hold in a field of any content',
    async () => {
      const place = (...fields: readonly string[]) => ({
        bsonType: 'object',
        properties: Object.fromEntries(fields.map((field) => [field, STRING])),
        additionalProperties: false,
      });
      const models = {
        Task: {
          collection: 'items',
          fields: ['_id', 'type'],
          variants: { Bug: 'bug', Story: 'story' },
        },
        Bug: { collection: 'items', fields: ['home'], base: 'Task' },
        Story: { collection: 'items', fields: ['home'], base: 'Task' },
      };
      const anyObject = { home: { bsonType: 'object' } };
      const documents = [
        { type: 'bug', home: { street: 'a', city: 'Oslo' } },
        { type: 'story', home: { city: 'Bergen' } },
      ];

      expect(
        await change(
          ofSchema(
            'from',
            models,
            tasks({ bug: { home: place('street', 'city') }, story: anyObject }),
          ),
          ofSchema('to', models, tasks({ bug: { home: place('street') }, story: anyObject })),
          documents,
        ),
      ).toEqual({ ok: false, asks: [], warned: [], documents });
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'fills a required field of a variant that another variant already had, only where it is missing',
    async () => {
      const models = (story: readonly string[]) => ({
        Task: {
          collection: 'items',
          fields: ['_id', 'type'],
          variants: { Bug: 'bug', Story: 'story' },
        },
        Bug: { collection: 'items', fields: ['severity'], base: 'Task' },
        Story: { collection: 'items', fields: story, base: 'Task' },
      });
      const severity = { severity: STRING };

      expect(
        await change(
          ofSchema('from', models([]), tasks({ bug: severity, story: {} })),
          ofSchema('to', models(['severity']), tasks({ bug: severity, story: severity })),
          [{ type: 'bug', severity: 'high' }, { type: 'story' }],
        ),
      ).toEqual({
        ok: true,
        asks: [],
        warned: [],
        documents: [
          { type: 'bug', severity: 'high' },
          { type: 'story', severity: '' },
        ],
      });
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'keeps the values of a field left out by mistake: with checkDocuments false the change applies, and updates of the documents fail until the next migration declares the field',
    async () => {
      const model = (hash: string, schema: ReturnType<typeof closed>) =>
        ofSchema(
          hash,
          { Post: { collection: 'items', fields: Object.keys(schema.properties) } },
          schema,
        );
      const optionalTitle = {
        ...closed({ text: STRING, title: STRING }),
        required: ['_id', 'text'],
      };
      const before = model('before', closed({ title: STRING, text: STRING }));
      const without = model('without', closed({ text: STRING }));
      const declared = model('declared', optionalTitle);
      const changeTo = (jsonSchema: object, checkDocuments: boolean) =>
        collMod(
          'items',
          { validator: { $jsonSchema: jsonSchema } },
          { id: 'validator.items.update', checkDocuments },
        );
      const update = () =>
        live
          .db()
          .collection('items')
          .updateMany({}, { $set: { text: 'c' } })
          .then(
            () => 'updated',
            () => 'refused',
          );
      await createItems(before, [{ title: 'a', text: 'b' }]);
      await live.initSignature(before);

      const first = await live.runOperations(
        [changeTo(closed({ text: STRING }), false)],
        before,
        without,
        { dirName: '20261201T0000_text' },
      );
      const between = await update();
      const second = await live.runOperations([changeTo(optionalTitle, true)], without, declared, {
        dirName: '20261202T0000_title',
      });

      expect({
        first: first.ok,
        between,
        second: second.ok,
        after: await update(),
        documents: await live.documents('items'),
      }).toEqual({
        first: true,
        between: 'refused',
        second: true,
        after: 'updated',
        documents: [{ title: 'a', text: 'c' }],
      });
    },
    timeouts.spinUpMongoMemoryServer,
  );
});
