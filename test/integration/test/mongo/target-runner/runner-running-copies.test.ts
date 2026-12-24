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
const DOCUMENTS = 20_000;

const live = useStatementsDatabase(DATABASE);

const items = { Item: { collection: 'items', fields: ['_id', 'name'] } };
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
      const target = live.db(database).collection('items_copy');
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

      const proxy = await outInterruptingClient(live.uri(), 'whileRunning');
      const result = await live
        .runOperations([copy], from, to, { client: proxy.client })
        .finally(() => proxy.close());
      const printed = printedQueryOf(result.ok ? undefined : result.failure.why, DATABASE);

      let listed = 0;
      let missed = 0;
      let shownAsAnotherOperation = 0;
      for (;;) {
        const found = await list(printed);
        const running = await copies();
        if (running.length === 0) break;
        if (found.length > 0) listed += 1;
        else missed += 1;
        if (running.some(({ command }) => command?.pipeline === undefined)) {
          shownAsAnotherOperation += 1;
        }
      }

      expect({
        missed,
        listed: listed > 20,
        shownAsAnotherOperation: shownAsAnotherOperation > 0,
        listedOnceEnded: await list(printed),
        copied: await target.countDocuments({ copied: true }),
      }).toEqual({
        missed: 0,
        listed: true,
        shownAsAnotherOperation: true,
        listedOnceEnded: [],
        copied: DOCUMENTS,
      });
      if (database !== DATABASE) await target.drop();
    },
    timeouts.spinUpMongoMemoryServer,
  );
});
