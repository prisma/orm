import { MongoCollection } from '@internal/mongo-contract';
import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import { collMod } from '@internal/target-mongo/migration';
import { timeouts } from '@repo/test-utils';
import { ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { contract } from './runner-statements-fixtures';
import {
  usersContract,
  usersSchema,
  usersValidatorChange,
  useUsersDatabase,
} from './runner-users-fixtures';

const live = useUsersDatabase('runner_document_check_reasons_test');
const PLAN = { name: { bsonType: 'string' }, plan: { bsonType: 'string' } };
const BY_HAND =
  'The old validator may reject a document changed to the new shape, so the update that fixes one can skip document validation: change them in mongosh with an update command that sets bypassDocumentValidation: true, such as db.runCommand({ update: "users", updates: [{ q: { _id: <id> }, u: { $set: { <field>: <value> } } }], bypassDocumentValidation: true }). To remove a field, use { $unset: { "<field>": "" } } in place of { $set: … }; to keep its values, declare it in the contract instead, or move them first if you renamed it.';
const BY_HAND_IN_MIGRATION =
  'The old validator may reject a document changed to the new shape, so the update that fixes one can skip document validation: change them with a dataTransform in the migration\'s migration.ts, or in mongosh with an update command that sets bypassDocumentValidation: true, such as db.runCommand({ update: "users", updates: [{ q: { _id: <id> }, u: { $set: { <field>: <value> } } }], bypassDocumentValidation: true }). To remove a field, use { $unset: { "<field>": "" } } in place of { $set: … }; to keep its values, declare it in the contract instead, or move them first if you renamed it.';

function run(operations: readonly AnyMongoMigrationOperation[], destination = usersContract(PLAN)) {
  return live.run(operations, destination);
}

describe('MongoMigrationRunner, what a failed document check names', () => {
  it(
    'names why the document it shows does not fit: a missing field, a type, and a field the validator does not name',
    async () => {
      await live.db().createCollection('users');
      await live
        .db()
        .collection('users')
        .insertOne({ _id: new ObjectId('64b7f0c2a1b2c3d4e5f60718'), name: 5, legacyScore: 3 });

      const result = await run([usersValidatorChange(PLAN)]);

      if (result.ok) throw new Error('Expected the validator change to stop at its document check');
      expect(result.failure.why).toContain(
        'It has _id ObjectId("64b7f0c2a1b2c3d4e5f60718"). That document has no "plan", holds a value of type int in "name", which the new validator does not allow there, and has "legacyScore", a field the new validator does not name.',
      );
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'names --backfill for a field the collection validator did not require, and says the old validator may reject a fix by hand',
    async () => {
      const nameOnly = { ...usersSchema(PLAN), required: ['_id', 'name'] };
      await live.db().createCollection('users', { validator: { $jsonSchema: nameOnly } });
      await live.db().collection('users').insertOne({ name: 'Ada' });

      const result = await run([usersValidatorChange(PLAN)]);

      if (result.ok) throw new Error('Expected the validator change to stop at its document check');
      expect(result.failure.why).toContain(
        `To give "plan" values you choose, plan the change with --backfill User.plan, as the steps to take describe. ${BY_HAND}`,
      );
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'offers a dataTransform and checkDocuments only for an application migration on disk, which has a migration.ts',
    async () => {
      const nameOnly = { ...usersSchema(PLAN), required: ['_id', 'name'] };
      await live.db().createCollection('users', { validator: { $jsonSchema: nameOnly } });
      await live
        .db()
        .collection('users')
        .insertOne({ _id: new ObjectId('64b7f0c2a1b2c3d4e5f60718'), name: 'Ada' });

      const advice = async (directory: { dirName: string; spaceId?: string }) => {
        const result = await live.run([usersValidatorChange(PLAN)], usersContract(PLAN), directory);
        if (result.ok)
          throw new Error('Expected the validator change to stop at its document check');
        return result.failure.why;
      };
      const found = `This validator change makes "plan" required. It has _id ObjectId("64b7f0c2a1b2c3d4e5f60718"). That document has no "plan". Find them all with db.getCollection("users").find(${JSON.stringify({ $nor: [{ $jsonSchema: usersSchema(PLAN) }] })}) in mongosh.`;

      expect([
        await advice({ dirName: '20261201T0000_plan' }),
        await advice({ dirName: '20261201T0000_plan', spaceId: 'audit' }),
      ]).toEqual([
        `${found} To give "plan" values you choose, plan the change with --backfill User.plan, as the steps to take describe. ${BY_HAND_IN_MIGRATION} You can instead apply the validator over them: set checkDocuments to false on this operation in the migration's migration.ts; then run that migration.ts with node; then run the command again. This operation did not change the validator. Once the documents are fixed, run the command again; operations that already ran are skipped. The failed apply changed nothing.`,
        `${found} ${BY_HAND.replace('; to keep its values, declare it in the contract instead, or move them first if you renamed it', '')} This migration belongs to an extension, so only a new version of the extension can change its operations. This operation did not change the validator. Once the documents are fixed, run the command again; operations that already ran are skipped. The failed apply changed nothing.`,
      ]);
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'names a value outside the enum the new validator gives the field',
    async () => {
      const withStatus = { name: { bsonType: 'string' }, status: { enum: ['active', 'paused'] } };
      await live.db().createCollection('users');
      await live
        .db()
        .collection('users')
        .insertOne({ _id: new ObjectId('64b7f0c2a1b2c3d4e5f60718'), name: 'Ada', status: 'gone' });

      const result = await run([usersValidatorChange(withStatus)], usersContract(withStatus));

      if (result.ok) throw new Error('Expected the validator change to stop at its document check');
      expect(result.failure.why).toContain(
        'It has _id ObjectId("64b7f0c2a1b2c3d4e5f60718"). That document holds "gone" in "status", a value the new validator does not allow there.',
      );
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'names --backfill only for the required fields the documents that do not fit lack',
    async () => {
      const nameOnly = { ...usersSchema(PLAN), required: ['_id', 'name'] };
      const withBorn = { ...PLAN, born: { bsonType: 'date' } };
      await live.db().createCollection('users', { validator: { $jsonSchema: nameOnly } });
      await live.db().collection('users').insertOne({ name: 'Ada', plan: 'free' });

      const result = await run([usersValidatorChange(withBorn)], usersContract(withBorn));

      if (result.ok) throw new Error('Expected the validator change to stop at its document check');
      expect(result.failure.why).toContain(
        `To give "born" values you choose, plan the change with --backfill User.born, as the steps to take describe. ${BY_HAND}`,
      );
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'names no --backfill for a field of a root model that shares the collection, which the planner would refuse',
    async () => {
      const root = (required: readonly string[]) => ({
        required: ['_id', ...required],
        properties: {
          _id: { bsonType: 'objectId' },
          name: { bsonType: 'string' },
          plan: { bsonType: 'string' },
        },
        additionalProperties: false,
      });
      const admin = {
        required: ['_id', 'level'],
        properties: { _id: { bsonType: 'objectId' }, level: { bsonType: 'string' } },
        additionalProperties: false,
      };
      const shared = (required: readonly string[]) => ({
        bsonType: 'object',
        anyOf: [root(required), admin],
      });
      await live.db().createCollection('users', { validator: { $jsonSchema: shared(['name']) } });
      await live.db().collection('users').insertOne({ name: 'Ada' });

      const result = await run(
        [
          collMod(
            'users',
            { validator: { $jsonSchema: shared(['name', 'plan']) } },
            { id: 'validator.users.update', checkDocuments: true },
          ),
        ],
        contract(
          'dest',
          {
            User: { collection: 'users', fields: ['_id', 'name', 'plan'] },
            Admin: { collection: 'users', fields: ['_id', 'level'] },
          },
          { users: new MongoCollection({}) },
        ),
      );

      if (result.ok) throw new Error('Expected the validator change to stop at its document check');
      expect({
        backfill: result.failure.why?.includes('--backfill'),
        byHand: result.failure.why?.includes('bypassDocumentValidation: true'),
      }).toEqual({ backfill: false, byHand: true });
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'names the reasons against the variant whose discriminator value the document holds',
    async () => {
      const variants = {
        bsonType: 'object',
        required: ['_id', 'kind'],
        properties: { _id: { bsonType: 'objectId' }, kind: { bsonType: 'string' } },
        oneOf: [
          {
            properties: {
              _id: { bsonType: 'objectId' },
              kind: { enum: ['a'] },
              x: { bsonType: 'string' },
            },
            required: ['kind', 'x'],
            additionalProperties: false,
          },
          {
            properties: {
              _id: { bsonType: 'objectId' },
              kind: { enum: ['b'] },
              y: { bsonType: 'string' },
              z: { bsonType: 'string' },
            },
            required: ['kind', 'y', 'z'],
            additionalProperties: false,
          },
        ],
      };
      await live.db().createCollection('users');
      await live.db().collection('users').insertOne({ kind: 'b' });

      const result = await run([
        collMod(
          'users',
          { validator: { $jsonSchema: variants } },
          { id: 'validator.users.update', checkDocuments: true },
        ),
      ]);

      if (result.ok) throw new Error('Expected the validator change to stop at its document check');
      expect(result.failure.why).toContain('That document has no "y" and has no "z".');
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'names the reasons against the right variant next to a base field with a one-value enum',
    async () => {
      const region = { bsonType: 'string', enum: ['EU'] };
      const variants = {
        bsonType: 'object',
        required: ['_id', 'kind', 'region'],
        properties: { _id: { bsonType: 'objectId' }, kind: { bsonType: 'string' }, region },
        oneOf: [
          {
            properties: {
              _id: { bsonType: 'objectId' },
              region,
              kind: { enum: ['a'] },
              x: { bsonType: 'string' },
            },
            required: ['kind', 'x'],
            additionalProperties: false,
          },
          {
            properties: {
              _id: { bsonType: 'objectId' },
              region,
              kind: { enum: ['b'] },
              y: { bsonType: 'string' },
              z: { bsonType: 'string' },
            },
            required: ['kind', 'y', 'z'],
            additionalProperties: false,
          },
        ],
      };
      await live.db().createCollection('users');
      await live.db().collection('users').insertOne({ kind: 'b', region: 'EU' });

      const result = await run([
        collMod(
          'users',
          { validator: { $jsonSchema: variants } },
          { id: 'validator.users.update', checkDocuments: true },
        ),
      ]);

      if (result.ok) throw new Error('Expected the validator change to stop at its document check');
      expect(result.failure.why).toContain('That document has no "y" and has no "z".');
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'names the fields whose accepted values the change alters, as what it touches',
    async () => {
      const ageSchema = (bsonType: string) => ({
        bsonType: 'object',
        required: ['_id', 'name'],
        properties: {
          _id: { bsonType: 'objectId' },
          name: { bsonType: 'string' },
          age: { bsonType },
        },
      });
      await live
        .db()
        .createCollection('users', { validator: { $jsonSchema: ageSchema('string') } });
      await live.db().collection('users').insertOne({ name: 'Ada', age: 'forty' });

      const result = await run([
        collMod(
          'users',
          { validator: { $jsonSchema: ageSchema('int') } },
          { id: 'validator.users.update', checkDocuments: true },
        ),
      ]);

      if (result.ok) throw new Error('Expected the validator change to stop at its document check');
      expect({
        start: result.failure.why?.split('. It has')[0],
        touched: result.failure.meta['documentsFailingValidator'],
      }).toMatchObject({
        start: 'This validator change changes what "age" accepts',
        touched: { requires: [], retypes: ['age'] },
      });
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'names a field one variant newly requires though another variant already required it',
    async () => {
      const variants = (bRequires: readonly string[]) => ({
        bsonType: 'object',
        required: ['_id', 'kind'],
        properties: { _id: { bsonType: 'objectId' }, kind: { bsonType: 'string' } },
        oneOf: [
          {
            properties: {
              _id: { bsonType: 'objectId' },
              kind: { enum: ['a'] },
              x: { bsonType: 'string' },
            },
            required: ['kind', 'x'],
            additionalProperties: false,
          },
          {
            properties: {
              _id: { bsonType: 'objectId' },
              kind: { enum: ['b'] },
              x: { bsonType: 'string' },
            },
            required: ['kind', ...bRequires],
            additionalProperties: false,
          },
        ],
      });
      await live.db().createCollection('users', { validator: { $jsonSchema: variants([]) } });
      await live.db().collection('users').insertOne({ kind: 'b' });

      const result = await run([
        collMod(
          'users',
          { validator: { $jsonSchema: variants(['x']) } },
          { id: 'validator.users.update', checkDocuments: true },
        ),
      ]);

      if (result.ok) throw new Error('Expected the validator change to stop at its document check');
      expect(result.failure.meta['documentsFailingValidator']).toMatchObject({
        requires: ['x'],
        retypes: [],
      });
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'names a field no value object declares any more, in an optional one, in a list and in a list inside one, by the path that $unset takes',
    async () => {
      const object = (properties: Record<string, unknown>) => ({
        bsonType: 'object',
        properties,
        additionalProperties: false,
      });
      const validator = (kept: Record<string, unknown>) => {
        const place = object({ street: { bsonType: 'string' }, ...kept });
        return object({
          _id: { bsonType: 'objectId' },
          home: { oneOf: [{ bsonType: 'null' }, place] },
          places: { bsonType: ['null', 'array'], items: { oneOf: [{ bsonType: 'null' }, place] } },
          firm: object({ offices: { bsonType: 'array', items: place } }),
        });
      };
      await live.db().createCollection('users', {
        validator: { $jsonSchema: validator({ city: { bsonType: 'string' } }) },
      });
      const place = { street: 's', city: 'c' };
      await live
        .db()
        .collection('users')
        .insertOne({
          home: place,
          places: [null, { street: 's' }, place, place],
          firm: { offices: [place] },
        });
      const change = collMod(
        'users',
        { validator: { $jsonSchema: validator({}) } },
        { id: 'validator.users.update', checkDocuments: true },
      );

      const result = await run([change]);

      if (result.ok) throw new Error('Expected the validator change to stop at its document check');
      expect(result.failure.why).toContain(
        'That document has "home.city", a field the new validator does not name, has "city" in an element of the list "places", a field the new validator does not name ($unset takes it at "places.$[].city"), and has "city" in an element of the list "firm.offices", a field the new validator does not name ($unset takes it at "firm.offices.$[].city").',
      );
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'names no field inside a value that may also be any object, or any list',
    async () => {
      const validator = (name: string) => {
        const place = {
          bsonType: 'object',
          properties: { street: { bsonType: 'string' } },
          additionalProperties: false,
        };
        return {
          bsonType: 'object',
          properties: {
            _id: { bsonType: 'objectId' },
            name: { bsonType: name },
            home: { anyOf: [{ bsonType: 'object' }, place] },
            places: { anyOf: [{ bsonType: 'array' }, { bsonType: 'array', items: place }] },
          },
          additionalProperties: false,
        };
      };
      await live
        .db()
        .createCollection('users', { validator: { $jsonSchema: validator('string') } });
      const place = { street: 's', city: 'c' };
      await live
        .db()
        .collection('users')
        .insertOne({ name: 'a', home: place, places: [place] });

      const result = await run([
        collMod(
          'users',
          { validator: { $jsonSchema: validator('int') } },
          { id: 'validator.users.update', checkDocuments: true },
        ),
      ]);

      if (result.ok) throw new Error('Expected the validator change to stop at its document check');
      expect(result.failure.why).toContain(
        'That document holds a value of type string in "name", which the new validator does not allow there.',
      );
    },
    timeouts.spinUpMongoMemoryServer,
  );

  describe('the caution that the document does not show its root model or variant', () => {
    const CAUTION =
      'It does not show which root model or variant it belongs to: these reasons are for the one it seems to fit best, and another may name a field that this one does not. Find out which it is before you remove a field.';
    const string = { bsonType: 'string' };
    const int = { bsonType: 'int' };
    const object = (properties: Record<string, unknown>) => ({
      bsonType: 'object',
      properties,
      additionalProperties: false,
    });
    const root = (properties: Record<string, unknown>) =>
      object({ _id: { bsonType: 'objectId' }, ...properties });
    const roots = (...properties: Record<string, unknown>[]) => ({
      bsonType: 'object',
      anyOf: properties.map(root),
    });
    const variants = (title: unknown) => ({
      bsonType: 'object',
      properties: { _id: { bsonType: 'objectId' }, kind: string },
      oneOf: ['bug', 'story'].map((kind) => root({ kind: { enum: [kind] }, title })),
    });
    const streets = { bsonType: 'array', items: object({ street: string }) };
    const places = { bsonType: 'array', items: object({ street: string, city: string }) };

    it.each([
      {
        name: 'two root models, and a key in a list that only the other one names',
        before: roots({ name: string, home: streets }, { name: string, home: places }),
        after: roots({ name: int, home: streets }, { name: int, home: places }),
        document: { name: 'a', home: [{ street: 's', city: 'keep' }] },
        uncertain: true,
      },
      {
        name: 'two root models, and a field that only the other one names',
        before: roots({ name: string }, { name: string, total: string }),
        after: roots({ name: string }, { name: string, total: int }),
        document: { name: 'a', total: '1' },
        uncertain: true,
      },
      {
        name: 'a discriminator value that no variant has',
        before: variants(string),
        after: variants(int),
        document: { kind: 'epic', title: 'a' },
        uncertain: true,
      },
      {
        name: 'one root model',
        before: root({ name: string }),
        after: root({ name: int }),
        document: { name: 'a' },
        uncertain: false,
      },
      {
        name: 'a discriminator value that picks a variant',
        before: variants(string),
        after: variants(int),
        document: { kind: 'story', title: 'a' },
        uncertain: false,
      },
    ])(
      '$name: $uncertain',
      async ({ before, after, document, uncertain }) => {
        await live.db().createCollection('users', { validator: { $jsonSchema: before } });
        await live.db().collection('users').insertOne(document, { bypassDocumentValidation: true });

        const result = await run([
          collMod(
            'users',
            { validator: { $jsonSchema: after } },
            { id: 'validator.users.update', checkDocuments: true },
          ),
        ]);

        if (result.ok)
          throw new Error('Expected the validator change to stop at its document check');
        const [reasons = '', advice] = (result.failure.why ?? '').split(' Find them all with ');
        expect({
          reasons: reasons.includes('That document '),
          caution: reasons.endsWith(CAUTION),
          unset: advice?.includes('$unset'),
        }).toEqual({ reasons: true, caution: uncertain, unset: true });
      },
      timeouts.spinUpMongoMemoryServer,
    );
  });

  it(
    'names why the document fails inside a value object',
    async () => {
      const withAddress = (zip: string) => ({
        bsonType: 'object',
        required: ['_id', 'address'],
        properties: {
          _id: { bsonType: 'objectId' },
          address: {
            bsonType: 'object',
            required: ['zip'],
            properties: { zip: { bsonType: zip } },
            additionalProperties: false,
          },
        },
        additionalProperties: false,
      });
      await live
        .db()
        .createCollection('users', { validator: { $jsonSchema: withAddress('string') } });
      await live
        .db()
        .collection('users')
        .insertOne({ address: { zip: '10115' } });

      const result = await run([
        collMod(
          'users',
          { validator: { $jsonSchema: withAddress('int') } },
          { id: 'validator.users.update', checkDocuments: true },
        ),
      ]);

      if (result.ok) throw new Error('Expected the validator change to stop at its document check');
      expect(result.failure.why).toContain(
        'That document holds a value of type string in "address.zip", which the new validator does not allow there.',
      );
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'names a field stored under a dotted name, which the validator cannot check',
    async () => {
      const dotted = {
        bsonType: 'object',
        required: ['_id', 'name', 'addr.zip'],
        properties: {
          _id: { bsonType: 'objectId' },
          name: { bsonType: 'string' },
          'addr.zip': { bsonType: 'string' },
        },
        additionalProperties: false,
      };
      await live.db().createCollection('users');
      await live.db().collection('users').insertOne({ name: 'Ada', 'addr.zip': '10115' });

      const result = await run([
        collMod(
          'users',
          { validator: { $jsonSchema: dotted } },
          { id: 'validator.users.update', checkDocuments: true },
        ),
      ]);

      if (result.ok) throw new Error('Expected the validator change to stop at its document check');
      expect({
        reason: result.failure.why?.includes(
          'That document has "addr.zip", which the new validator cannot check: MongoDB reads a name containing "." as a path into embedded documents.',
        ),
        advice: result.failure.why?.includes(
          'A document that holds such a field can never fit the validator, so changing the documents does not help: store the field under a name without "." that does not start with "$".',
        ),
        changeThem: result.failure.why?.includes('change them with a dataTransform'),
      }).toEqual({ reason: true, advice: true, changeThem: false });
    },
    timeouts.spinUpMongoMemoryServer,
  );
});
