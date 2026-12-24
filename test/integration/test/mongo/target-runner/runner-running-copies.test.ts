import type { MigrationOperationPolicy } from '@internal/framework-components/control';
import { MongoCollection } from '@internal/mongo-contract';
import { dataTransform, rawAggregate } from '@internal/target-mongo/migration';
import { timeouts } from '@repo/test-utils';
import type { Document } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { INTERRUPTED_APP, outInterruptingClient } from './out-interruption-proxy';
import { type PrintedQuery, printedQueryOf } from './printed-query';
import { contract, useStatementsDatabase } from './runner-statements-fixtures';

const DATABASE = 'runner_running_copies_test';
const OTHER_DATABASE = 'runner_running_copies_other_test';
const DOCUMENTS = 2000;
const POLLS_WHILE_HELD = 25;

const live = useStatementsDatabase(DATABASE);

const policy: MigrationOperationPolicy = { allowedOperationClasses: ['data'] };

const migrationOf = (...collections: readonly string[]) => {
  const models = Object.fromEntries(
    collections.map((collection) => [collection, { collection, fields: ['_id', 'name'] }]),
  );
  const stored = () =>
    Object.fromEntries(collections.map((collection) => [collection, new MongoCollection({})]));
  return { from: contract('from', models, stored()), to: contract('to', models, stored()) };
};

type Into = string | { readonly db: string; readonly coll: string };

const copyInto = (into: Into) =>
  dataTransform('copy the items', {
    run: () =>
      rawAggregate('items', [{ $merge: { into, whenMatched: [{ $set: { copied: true } }] } }]),
  });

/** The pipeline `migration plan` prints for a move into a collection that is not time-series. */
const plannedMove = dataTransform('move the items', {
  run: () =>
    rawAggregate('items', [
      { $match: {} },
      { $set: { copied: true } },
      { $merge: { into: 'items_copy' } },
    ]),
});

describe('MongoMigrationRunner - a $merge whose connection drops while it runs', () => {
  it.each([
    {
      copy: 'a copy into the same database',
      operation: copyInto('items_copy'),
      database: DATABASE,
      hidden: true,
    },
    {
      copy: 'a copy into another database',
      operation: copyInto({ db: OTHER_DATABASE, coll: 'items_copy' }),
      database: OTHER_DATABASE,
      hidden: true,
    },
    {
      copy: 'a move the planner prints',
      operation: plannedMove,
      database: DATABASE,
      hidden: false,
    },
  ])(
    'prints a query that lists $copy in every poll until it ends, after which the run succeeds',
    async ({ operation, database, hidden }) => {
      const { from, to } = migrationOf('items', ...(database === DATABASE ? ['items_copy'] : []));
      const admin = live.db().admin();
      const target = live.db().client.db(database).collection('items_copy');
      await live.initSignature(from);
      const documents = Array.from({ length: DOCUMENTS }, (_, name) => ({ name }));
      await live.db().collection('items').insertMany(documents);
      await target.drop();
      await target.insertMany(documents);
      const list = ({ pipeline, options }: PrintedQuery): Promise<Document[]> =>
        live.db().client.db('admin').aggregate(pipeline, options).toArray();
      const copies = () =>
        list({
          pipeline: [
            { $currentOp: { allUsers: true } },
            {
              $match: {
                active: true,
                appName: INTERRUPTED_APP,
                'command.hello': { $exists: false },
              },
            },
          ],
          options: undefined,
        });

      let writesHeld = false;
      const holdWrites = async () => {
        await admin.command({ fsync: 1, lock: true });
        writesHeld = true;
      };
      const proxy = await outInterruptingClient(live.uri(), 'whileRunning', holdWrites);
      let printed: PrintedQuery = { pipeline: [], options: undefined };
      let missed = 0;
      let listed = 0;
      let held: Document[] = [];
      const poll = async () => {
        const found = await list(printed);
        const running = await copies();
        if (running.length === 0) return running;
        if (running.every(({ opid }) => found.some((shown) => shown['opid'] === opid))) listed += 1;
        else missed += 1;
        return running;
      };
      try {
        const result = await live
          .runOperations([operation], from, to, { policy, client: proxy.client })
          .finally(() => proxy.close());
        printed = printedQueryOf(result.ok ? undefined : result.failure.why);
        for (let polls = 0; polls < POLLS_WHILE_HELD; polls += 1) {
          held = await poll();
        }
      } finally {
        if (writesHeld) await admin.command({ fsyncUnlock: 1 });
      }
      const listedWhileHeld = listed;
      while ((await poll()).length > 0);

      const copied = await target.countDocuments({ copied: true });
      const again = await live.runOperations([operation], from, to, { policy });

      expect({
        options: printed.options,
        held: held.length,
        shownAsAggregate: held.some(({ command }) => command.pipeline !== undefined),
        listedWhileHeld,
        missed,
        listedOnceEnded: await list(printed),
        copied,
        again: again.ok ? 'applied' : again.failure,
        documents: await target.countDocuments(),
      }).toEqual({
        options: { readPreference: 'primary' },
        held: 1,
        shownAsAggregate: hidden ? false : expect.any(Boolean),
        listedWhileHeld: POLLS_WHILE_HELD,
        missed: 0,
        listedOnceEnded: [],
        copied: DOCUMENTS,
        again: 'applied',
        documents: DOCUMENTS,
      });
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it('prints a query that leaves out only the operations it knows to be reads', async () => {
    const { from, to } = migrationOf('items');
    const lsid = { id: 1 };
    const items = `${DATABASE}.items`;
    const reading = { aggregate: 'items', pipeline: [{ $match: {} }] };
    const copying = { aggregate: 'items', pipeline: [{ $match: {} }, { $out: 'items_copy' }] };
    const getMore = { op: 'getmore', ns: items, lsid, command: { getMore: 1 } };
    const shapes = {
      aggregate: { op: 'command', ns: items, lsid, command: copying },
      'write of a $merge': { op: 'update', ns: `${DATABASE}.items_copy`, lsid, command: { q: {} } },
      'between two writes': { op: 'none', ns: '', lsid, command: {} },
      'without a namespace': { op: 'command', lsid, command: {} },
      'temporary collection': { op: 'insert', ns: `${DATABASE}.tmp.agg_out.1`, lsid, command: {} },
      'getMore of a copy': { ...getMore, cursor: { originatingCommand: copying } },
      'getMore of an unknown command': getMore,
      'getMore of a read': { ...getMore, cursor: { originatingCommand: reading } },
      find: { op: 'query', ns: items, lsid, command: { find: 'items' } },
      count: { op: 'command', ns: items, lsid, command: { count: 'items' } },
      distinct: { op: 'command', ns: items, lsid, command: { distinct: 'items' } },
      'aggregate that reads': { op: 'command', ns: items, lsid, command: reading },
      'write in another database': { op: 'update', ns: 'other.items', lsid, command: { q: {} } },
    };
    await live.initSignature(from);
    const proxy = await outInterruptingClient(live.uri(), 'beforeCommit');
    const result = await live
      .runOperations([copyInto('items_copy')], from, to, { policy, client: proxy.client })
      .finally(() => proxy.close());
    const printed = printedQueryOf(result.ok ? undefined : result.failure.why);
    const operations = live.db().collection<Document>('operations');
    await operations.insertMany(
      Object.entries(shapes).map(([shape, operation]) => ({ shape, active: true, ...operation })),
    );
    const listed = await operations.aggregate(printed.pipeline.slice(1)).toArray();

    expect(listed.map(({ shape }) => shape)).toEqual([
      'aggregate',
      'write of a $merge',
      'between two writes',
      'without a namespace',
      'temporary collection',
      'getMore of a copy',
      'getMore of an unknown command',
    ]);
  });
});
