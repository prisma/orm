import type { MigrationOperationPolicy } from '@internal/framework-components/control';
import { MongoCollection } from '@internal/mongo-contract';
import { dataTransform, rawAggregate } from '@internal/target-mongo/migration';
import { timeouts } from '@repo/test-utils';
import type { Document } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { INTERRUPTED_APP, outInterruptingClient } from './out-interruption-proxy';
import { printedQueryOf } from './printed-query';
import { contract, useStatementsDatabase } from './runner-statements-fixtures';

const DATABASE = 'runner_running_copies_test';
const OTHER_DATABASE = 'runner_running_copies_other_test';
const DOCUMENTS = 2000;
const POLLS_WHILE_HELD = 25;

const live = useStatementsDatabase(DATABASE);

const items = { Item: { collection: 'items', fields: ['_id', 'name'] } };
const policy: MigrationOperationPolicy = { allowedOperationClasses: ['data'] };
const from = contract('from', items, { items: new MongoCollection({}) });
const to = contract('to', items, { items: new MongoCollection({}) });

describe('MongoMigrationRunner - a $merge whose connection drops while it runs', () => {
  it.each([
    { where: 'the same database', into: 'items_copy', database: DATABASE },
    {
      where: 'another database',
      into: { db: OTHER_DATABASE, coll: 'items_copy' },
      database: OTHER_DATABASE,
    },
  ])(
    'prints a query that lists the copy into $where in every poll until it ends',
    async ({ into, database }) => {
      const admin = live.db().admin();
      const target = live.db().client.db(database).collection('items_copy');
      await live.initSignature(from);
      const documents = Array.from({ length: DOCUMENTS }, (_, name) => ({ name }));
      await live.db().collection('items').insertMany(documents);
      await target.insertMany(documents);
      const copy = dataTransform('copy the items', {
        run: () =>
          rawAggregate('items', [{ $merge: { into, whenMatched: [{ $set: { copied: true } }] } }]),
      });
      const list = async (pipeline: Document[]): Promise<Document[]> =>
        (await admin.command({ aggregate: 1, pipeline, cursor: {} }))['cursor'].firstBatch;
      const copies = () =>
        list([
          { $currentOp: { allUsers: true } },
          {
            $match: {
              active: true,
              appName: INTERRUPTED_APP,
              'command.hello': { $exists: false },
            },
          },
        ]);

      let held = false;
      const holdWrites = async () => {
        await admin.command({ fsync: 1, lock: true });
        held = true;
      };
      const proxy = await outInterruptingClient(live.uri(), 'whileRunning', holdWrites);
      let printed: Document[] = [];
      let missed = 0;
      let listed = 0;
      let shownAs: unknown[] = [];
      const poll = async () => {
        const found = await list(printed);
        const running = await copies();
        if (running.length > 0 && found.length === 0) missed += 1;
        if (running.length > 0 && found.length > 0) listed += 1;
        return running;
      };
      try {
        const result = await live
          .runOperations([copy], from, to, { policy, client: proxy.client })
          .finally(() => proxy.close());
        printed = printedQueryOf(result.ok ? undefined : result.failure.why, DATABASE);
        for (let polls = 0; polls < POLLS_WHILE_HELD; polls += 1) {
          shownAs = (await poll()).map(({ op }) => op);
        }
      } finally {
        if (held) await admin.command({ fsyncUnlock: 1 });
      }
      const listedWhileHeld = listed;
      while ((await poll()).length > 0);

      expect({
        shownAs,
        listedWhileHeld,
        missed,
        listedOnceEnded: await list(printed),
        copied: await target.countDocuments({ copied: true }),
      }).toEqual({
        shownAs: ['update'],
        listedWhileHeld: POLLS_WHILE_HELD,
        missed: 0,
        listedOnceEnded: [],
        copied: DOCUMENTS,
      });
      if (database !== DATABASE) await target.drop();
    },
    timeouts.spinUpMongoMemoryServer,
  );
});
