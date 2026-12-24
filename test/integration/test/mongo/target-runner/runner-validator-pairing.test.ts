import { MongoCollection } from '@internal/mongo-contract';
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
