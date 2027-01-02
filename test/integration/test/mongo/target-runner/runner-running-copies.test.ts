import type { MigrationOperationPolicy } from '@internal/framework-components/control';
import { MongoCollection } from '@internal/mongo-contract';
import { dataTransform, rawAggregate } from '@internal/target-mongo/migration';
import { timeouts } from '@repo/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { runErrorReferenceQuery } from './error-reference-query';
import { outInterruptingClient } from './out-interruption-proxy';
import { contract, useStatementsDatabase } from './runner-statements-fixtures';

const DATABASE = 'runner_running_copies_test';
const OTHER_DATABASE = 'runner_running_copies_other_test';
const POLLS = 25;

const live = useStatementsDatabase(DATABASE);
const policy: MigrationOperationPolicy = { allowedOperationClasses: ['data'] };
const models = { Item: { collection: 'items', fields: ['name'] } };
const from = contract('from', models, { items: new MongoCollection({}) });
const to = contract('to', models, { items: new MongoCollection({}) });

describe('MongoMigrationRunner - a $merge whose connection drops while it runs', () => {
  it.each([
    {
      copy: 'a copy into the same database',
      into: 'items_copy',
      database: DATABASE,
      other: undefined,
      target: 'items_copy',
    },
    {
      copy: 'a copy into another database',
      into: { db: OTHER_DATABASE, coll: 'items_copy' },
      database: OTHER_DATABASE,
      other: OTHER_DATABASE,
      target: `${OTHER_DATABASE}.items_copy`,
    },
  ])(
    'names the section of the error reference whose query lists $copy while the server shows only the write it is making',
    async ({ into, database, other, target: targetCollection }) => {
      const admin = live.db().admin();
      const target = live.db().client.db(database).collection('items_copy');
      const documents = Array.from({ length: 2000 }, (_, name) => ({ name }));
      await live.initSignature(from);
      await live.db().collection('items').insertMany(documents);
      await target.deleteMany({});
      await target.insertMany(documents);
      const operation = dataTransform('copy the items', {
        run: () =>
          rawAggregate('items', [{ $merge: { into, whenMatched: [{ $set: { copied: true } }] } }]),
      });

      const heldWrite = { op: 'update', ns: `${database}.items_copy` };
      let writesHeld = false;
      const proxy = await outInterruptingClient(live.uri(), 'whileRunning', async () => {
        await admin.command({ fsync: 1, lock: true });
        writesHeld = true;
      });
      let failure: unknown;
      const polls: unknown[] = [];
      try {
        const result = await live
          .runOperations([operation], from, to, { policy, client: proxy.client })
          .finally(() => proxy.close());
        failure = result.ok ? undefined : result.failure;
        const listed = async () =>
          (await runErrorReferenceQuery(live.db(), other)).map(({ op, ns }) => ({ op, ns }));
        await vi.waitFor(async () => {
          expect(await listed(), `The query did not list the update of ${heldWrite.ns}`).toEqual([
            heldWrite,
          ]);
        }, timeouts.databaseOperation);
        while (polls.length < POLLS) polls.push(await listed());
      } finally {
        if (writesHeld) await admin.command({ fsyncUnlock: 1 });
      }

      expect(failure).toMatchObject({
        code: 'MIGRATION.EXECUTION_FAILED',
        message: expect.stringContaining(
          `Its copy into collection ${targetCollection} may have finished all the same. The steps that come before the next run are in the error reference, under "Checking that a MongoDB copy has ended".`,
        ),
      });
      expect(polls).toEqual(Array(POLLS).fill([heldWrite]));
      await vi.waitFor(async () => {
        expect({
          copied: await target.countDocuments({ copied: true }),
          listed: await runErrorReferenceQuery(live.db(), other),
        }).toEqual({ copied: documents.length, listed: [] });
      }, timeouts.databaseOperation);
    },
    timeouts.spinUpMongoMemoryServer,
  );
});
