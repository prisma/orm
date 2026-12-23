import { all, optionalFilters, orm } from '@internal/sql-orm-client';
import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { describe, expect, it } from 'vitest';
import type { Contract } from './fixtures/polymorphism-variant-relations/generated/contract';
import contractJson from './fixtures/polymorphism-variant-relations/generated/contract.json' with {
  type: 'json',
};
import { contextFor, type IncludeStrategy, includeStrategies } from './helpers';
import { timeouts, withPushedContractRuntime } from './integration-helpers';
import type { PgIntegrationRuntime } from './runtime-helpers';

const contract = new PostgresContractSerializer().deserializeContract<Contract>(contractJson);

function clientOf(runtime: PgIntegrationRuntime, strategy: IncludeStrategy = 'join') {
  return orm({ runtime, context: contextFor(contract, strategy) }).public;
}

type Client = ReturnType<typeof clientOf>;

const crash = { id: 1, title: 'Crash', type: 'bug', severity: 'high', assigneeId: 1 };
const typo = { id: 2, title: 'Typo', type: 'bug', severity: 'low', assigneeId: null };
const darkMode = {
  id: 3,
  title: 'Dark mode',
  type: 'feature',
  code: 'dark',
  priority: 1,
  assigneeId: 1,
};
const exporting = {
  id: 4,
  title: 'Export',
  type: 'feature',
  code: 'export',
  priority: 3,
  assigneeId: 1,
};
const search = {
  id: 5,
  title: 'Search',
  type: 'feature',
  code: 'search',
  priority: 3,
  assigneeId: 2,
};

async function withRows(fn: (runtime: PgIntegrationRuntime) => Promise<void>): Promise<void> {
  await withPushedContractRuntime(contract, async (runtime) => {
    await runtime.query("insert into people (id, name) values (1, 'Ada'), (2, 'Grace')");
    await runtime.query(`
      insert into tasks (id, title, type, severity, bug_assignee_id, effort) values
        (1, 'Crash', 'bug', 'high', 1, null),
        (2, 'Typo', 'bug', 'low', null, null),
        (3, 'Dark mode', 'feature', null, null, null),
        (4, 'Export', 'feature', null, null, null),
        (5, 'Search', 'feature', null, null, null),
        (6, 'Dishes', 'chore', null, null, 2)
    `);
    await runtime.query(`
      insert into features (id, code, priority, feature_assignee_id) values
        (3, 'dark', 1, 1), (4, 'export', 3, 1), (5, 'search', 3, 2)
    `);
    await runtime.query(
      "insert into releases (id, name, feature_code) values (1, 'June', 'dark'), (2, 'July', null)",
    );
    await runtime.query("select setval(pg_get_serial_sequence('tasks', 'id'), 6)");
    runtime.resetExecutions();
    await fn(runtime);
  });
}

async function insertStory(runtime: PgIntegrationRuntime): Promise<void> {
  await runtime.query("insert into tasks (id, title, type) values (7, 'Sign in', 'story')");
  await runtime.query(
    "insert into stories (id, title, points, author_id) values (7, 'sign-in', 3, 1)",
  );
}

async function storedIds(runtime: PgIntegrationRuntime) {
  return {
    tasks: (await runtime.query<{ id: number }>('select id from tasks order by id')).map(
      ({ id }) => id,
    ),
    features: (await runtime.query<{ id: number }>('select id from features order by id')).map(
      ({ id }) => id,
    ),
  };
}

async function assignees(runtime: PgIntegrationRuntime) {
  return runtime.query('select id, feature_assignee_id as assignee from features order by id');
}

const byId = { tasks: [1, 2, 3, 4, 5, 6], features: [3, 4, 5] };

function test(name: string, fn: () => Promise<void>) {
  it(name, fn, timeouts.spinUpPpgDev);
}

describe('integration/variant-collections', () => {
  describe('a variant that shares the base table', () => {
    test('reads only its rows, with every base and own field', async () => {
      await withRows(async (runtime) => {
        const db = clientOf(runtime);
        expect({
          all: await db.Bug.orderBy((b) => b.id.asc()).all(),
          first: await db.Bug.first({ title: 'Typo', severity: 'low' }),
          otherVariant: await db.Bug.first({ id: 3 }),
          selected: await db.Bug.where({ id: 1 }).select('title', 'severity', 'type').all(),
          counted: await db.Bug.aggregate((a) => ({ count: a.count(), max: a.max('severity') })),
          grouped: await db.Bug.groupBy('type').aggregate((a) => ({ count: a.count() })),
        }).toEqual({
          all: [crash, typo],
          first: typo,
          otherVariant: null,
          selected: [{ title: 'Crash', severity: 'high', type: 'bug' }],
          counted: { count: 2, max: 'low' },
          grouped: [{ type: 'bug', count: 2 }],
        });
      });
    });

    test('updates and deletes only its rows', async () => {
      await withRows(async (runtime) => {
        const db = clientOf(runtime);
        expect(await db.Bug.where({ id: 3 }).updateAll({ title: 'Hijacked' })).toEqual([]);
        expect(
          await db.Bug.where({ severity: 'high' }).updateAndCount({
            title: 'Panic',
            severity: 'max',
          }),
        ).toBe(1);
        expect(await db.Bug.where((b) => b.id.gt(1)).deleteAndCount()).toBe(1);
        expect(await db.Bug.where(all()).deleteAll()).toEqual([
          { ...crash, title: 'Panic', severity: 'max' },
        ]);
        expect(await storedIds(runtime)).toEqual({ tasks: [3, 4, 5, 6], features: [3, 4, 5] });
      });
    });

    test('creates a row of the variant', async () => {
      await withRows(async (runtime) => {
        const db = clientOf(runtime);
        expect(await db.Bug.create({ title: 'Freeze', severity: 'high' })).toEqual({
          id: 7,
          title: 'Freeze',
          type: 'bug',
          severity: 'high',
          assigneeId: null,
        });
      });
    });

    test('refuses an upsert on a key another variant holds, and leaves that row unchanged', async () => {
      await withRows(async (runtime) => {
        const db = clientOf(runtime);
        await expect(
          db.Chore.upsert({
            create: { id: 1, title: 'Hijacked', effort: 1 },
            update: { title: 'Hijacked' },
          }),
        ).rejects.toMatchObject({ code: 'ORM.VARIANT_KEY_CONFLICT' });
        expect(await db.Bug.first({ id: 1 })).toEqual(crash);
      });
    });

    test('refuses a second variant() and an unknown field, naming the variant', async () => {
      await withRows(async (runtime) => {
        const db = clientOf(runtime);
        // @ts-expect-error the variant is already selected
        expect(() => db.Bug.variant('bug')).toThrow(
          expect.objectContaining({
            code: 'ORM.OPERATION_UNSUPPORTED',
            meta: expect.objectContaining({
              variant: 'bug',
              variantModel: 'Bug',
              reason: 'variant-already-selected',
            }),
          }),
        );
        expect(() => db.Bug.select('nope' as never)).toThrow(
          expect.objectContaining({
            code: 'ORM.FIELD_UNKNOWN',
            message: 'Model "Bug" has no field "nope"',
          }),
        );
      });
    });
  });

  describe('a variant with its own table', () => {
    test('reads and writes both tables', async () => {
      await withRows(async (runtime) => {
        const db = clientOf(runtime);
        expect(
          await db.Feature.where({ priority: 3 })
            .orderBy((f) => f.title.asc())
            .all(),
        ).toEqual([exporting, search]);
        expect(
          await db.Feature.where({ id: 3 }).updateFirst({ title: 'Dark theme', priority: 2 }),
        ).toEqual({ ...darkMode, title: 'Dark theme', priority: 2 });
        expect(await db.Feature.create({ title: 'Sync', code: 'sync', priority: 9 })).toEqual({
          id: 7,
          title: 'Sync',
          type: 'feature',
          code: 'sync',
          priority: 9,
          assigneeId: null,
        });
        expect(await db.Feature.where({ title: 'Export' }).deleteAll()).toEqual([exporting]);
        expect(await storedIds(runtime)).toEqual({
          tasks: [1, 2, 3, 5, 6, 7],
          features: [3, 5, 7],
        });
      });
    });

    test('finds a row by a unique key of its own', async () => {
      await withRows(async (runtime) => {
        const db = clientOf(runtime);
        expect(await db.Feature.whereUnique({ code: 'export' }).first()).toEqual(exporting);
      });
    });
  });

  test('own fields work in every call that takes a field', async () => {
    await withRows(async (runtime) => {
      const { Bug, Feature } = clientOf(runtime);
      const byPriority = Feature.orderBy([(f) => f.priority.asc(), (f) => f.id.asc()]);
      expect({
        grouped: await Feature.groupBy('priority')
          .orderBy((g) => g.priority.asc())
          .aggregate((a) => ({ count: a.count() })),
        aggregated: await Feature.aggregate((a) => ({
          sum: a.sum('priority'),
          min: a.min('priority'),
          max: a.max('priority'),
        })),
        distinct: await Feature.distinct('priority')
          .orderBy((f) => f.priority.asc())
          .select('priority')
          .all(),
        distinctOn: await byPriority.distinctOn('priority').select('id').all(),
        afterCursor: await byPriority.cursor({ priority: 3, id: 4 }).select('id').all(),
        severities: await Bug.distinct('severity')
          .orderBy((b) => b.severity.asc())
          .select('severity')
          .all(),
        optional: await Bug.with(optionalFilters({ severity: 'low', title: undefined }))
          .select('id')
          .all(),
      }).toEqual({
        grouped: [
          { priority: 1, count: 1 },
          { priority: 3, count: 2 },
        ],
        aggregated: { sum: 7, min: 1, max: 3 },
        distinct: [{ priority: 1 }, { priority: 3 }],
        distinctOn: [{ id: 3 }, { id: 4 }],
        afterCursor: [{ id: 5 }],
        severities: [{ severity: 'high' }, { severity: 'low' }],
        optional: [{ id: 2 }],
      });
    });
  });

  test('upsert updates an existing row in both tables, creates a new one in both, and refuses the key of another variant', async () => {
    await withRows(async (runtime) => {
      const { Feature, Bug } = clientOf(runtime);
      expect(
        await Feature.upsert({
          create: { id: 3, title: 'New', code: 'new', priority: 0 },
          update: { title: 'Dark theme', priority: 2 },
        }),
      ).toEqual({ ...darkMode, title: 'Dark theme', priority: 2 });
      expect(
        await Feature.upsert({
          create: { id: 9, title: 'New', code: 'new', priority: 0 },
          update: { priority: 2 },
        }),
      ).toEqual({
        id: 9,
        title: 'New',
        type: 'feature',
        code: 'new',
        priority: 0,
        assigneeId: null,
      });
      await expect(
        Feature.upsert({
          create: { id: 1, title: 'Hijacked', code: 'hijacked', priority: 0 },
          update: { title: 'Hijacked' },
        }),
      ).rejects.toMatchObject({ code: 'ORM.VARIANT_KEY_CONFLICT' });
      expect(await Bug.first({ id: 1 })).toEqual(crash);
    });
  });

  test('a base row without its variant row is found by SQL, and completed by upsert or deleted through the base', async () => {
    await withRows(async (runtime) => {
      const { Task, Feature } = clientOf(runtime);
      const missing = () =>
        runtime.query(
          "select t.id, t.title from tasks t left join features f on f.id = t.id where t.type = 'feature' and f.id is null order by t.id",
        );
      const baseRows = () => runtime.query('select * from tasks where id in (3, 4) order by id');
      await runtime.query('delete from releases');
      await runtime.query('delete from features where id in (3, 4)');
      const before = await baseRows();
      expect(await missing()).toEqual([
        { id: 3, title: 'Dark mode' },
        { id: 4, title: 'Export' },
      ]);
      expect(await Feature.all()).toEqual([search]);

      await Task.variant('feature').upsert({
        create: { id: 3, title: 'Dark mode', code: 'dark', priority: 7 },
        update: {},
      });
      expect(await baseRows()).toEqual(before);
      expect(await Feature.where({ id: 3 }).all()).toEqual([
        { ...darkMode, priority: 7, assigneeId: null },
      ]);

      await Task.where({ id: 4 }).deleteAll();
      expect(await missing()).toEqual([]);
      expect(await storedIds(runtime)).toEqual({ tasks: [1, 2, 3, 5, 6], features: [3, 5] });
    });
  });

  test('a create without a required field of the variant is refused, naming the field', async () => {
    await withRows(async (runtime) => {
      await expect(
        clientOf(runtime).Bug.create({ title: 'Freeze' } as never),
      ).rejects.toMatchObject({
        code: 'ORM.FIELD_REQUIRED',
        meta: { field: 'severity', variant: 'bug' },
      });
    });
  });

  test('make and take the same fragments as variant()', async () => {
    await withRows(async (runtime) => {
      const db = clientOf(runtime);
      const severe = db.Bug.fragment((bugs) => bugs.where({ severity: 'high' }));
      const titled = db.Task.variant('bug').fragment((bugs) => bugs.select('id', 'title'));
      expect({
        own: await db.Bug.with(severe).all(),
        narrowed: await db.Task.variant('bug').with(severe).all(),
        fromNarrowed: await db.Bug.where({ id: 2 }).with(titled).all(),
      }).toEqual({ own: [crash], narrowed: [crash], fromNarrowed: [{ id: 2, title: 'Typo' }] });
    });
  });
});

describe.each(includeStrategies)('integration/variant-collections relations (%s)', (strategy) => {
  const run = (fn: (db: Client, runtime: PgIntegrationRuntime) => Promise<void>) =>
    withRows((runtime) => fn(clientOf(runtime, strategy), runtime));

  test('include returns full rows of the variant', async () => {
    await run(async (db) => {
      expect(
        await db.Person.include('bugs')
          .include('features', (f) => f.orderBy((row) => row.id.asc()))
          .orderBy((p) => p.id.asc())
          .all(),
      ).toEqual([
        { id: 1, name: 'Ada', bugs: [crash], features: [darkMode, exporting] },
        { id: 2, name: 'Grace', bugs: [], features: [search] },
      ]);
    });
  });

  test('a refinement selects, filters, orders, pages and reduces by inherited and own fields', async () => {
    await run(async (db) => {
      expect(
        await db.Person.where({ id: 1 })
          .include('features', (f) =>
            f.combine({
              titles: f
                .where({ title: 'Export' })
                .select('title', 'priority')
                .orderBy((row) => row.priority.desc()),
              last: f
                .orderBy((row) => row.priority.desc())
                .limit(1)
                .select('id'),
              priorities: f.sum('priority'),
              total: f.count(),
              distinct: f
                .distinct('priority')
                .orderBy((row) => row.id.asc())
                .select('priority'),
            }),
          )
          .all(),
      ).toEqual([
        {
          id: 1,
          name: 'Ada',
          features: {
            titles: [{ title: 'Export', priority: 3 }],
            last: [{ id: 4 }],
            priorities: 4,
            total: 2,
            distinct: [{ priority: 1 }, { priority: 3 }],
          },
        },
      ]);
    });
  });

  test('a nested include reads the parent of a variant and its relations', async () => {
    await run(async (db) => {
      expect(
        await db.Person.where({ id: 1 })
          .select('id')
          .include('features', (f) =>
            f
              .where({ priority: 1 })
              .select('id')
              .include('releases', (r) => r.select('name'))
              .include('assignee'),
          )
          .all(),
      ).toEqual([
        {
          id: 1,
          features: [{ id: 3, releases: [{ name: 'June' }], assignee: { id: 1, name: 'Ada' } }],
        },
      ]);
    });
  });

  test("a relation that references the variant's own key reads it", async () => {
    await run(async (db) => {
      expect(
        await db.Release.include('feature')
          .orderBy((r) => r.id.asc())
          .all(),
      ).toEqual([
        { id: 1, name: 'June', featureCode: 'dark', feature: darkMode },
        { id: 2, name: 'July', featureCode: null, feature: null },
      ]);
      expect(
        await db.Release.where((r) => r.feature.some({ title: 'Dark mode', priority: 1 }))
          .select('id')
          .all(),
      ).toEqual([{ id: 1 }]);
      expect(
        await db.Release.orderBy([(r) => r.feature.title.asc(), (r) => r.id.asc()])
          .select('id')
          .all(),
      ).toEqual([{ id: 1 }, { id: 2 }]);
      expect(
        await db.Release.where({ id: 2 })
          .include('feature', (f) => f.select('id'))
          .updateFirst({ feature: (f) => f.connect({ code: 'search' }) }),
      ).toEqual({ id: 2, name: 'July', featureCode: 'search', feature: { id: 5 } });
    });
  });

  test('relation filters and counts see rows of the variant only', async () => {
    await run(async (db, runtime) => {
      await runtime.query('update tasks set bug_assignee_id = 2 where id = 6');
      const ids = async (rows: PromiseLike<{ id: number }[]>) => (await rows).map(({ id }) => id);
      const people = db.Person.orderBy((p) => p.id.asc()).select('id');
      expect({
        inherited: await ids(people.where((p) => p.features.some({ title: 'Search' })).all()),
        own: await ids(people.where((p) => p.features.some((f) => f.priority.eq(1))).all()),
        every: await ids(people.where((p) => p.features.every((f) => f.priority.eq(3))).all()),
        none: await ids(people.where((p) => p.bugs.none()).all()),
        ordered: await ids(
          db.Person.orderBy((p) => p.features.count({ priority: 3 }).desc())
            .orderBy((p) => p.features.count().desc())
            .select('id')
            .all(),
        ),
      }).toEqual({ inherited: [2], own: [1], every: [2], none: [2], ordered: [1, 2] });
      expect(await db.Person.where({ id: 2 }).include('bugs').all()).toEqual([
        { id: 2, name: 'Grace', bugs: [] },
      ]);
    });
  });

  test('nested create writes a row of the variant, linked to the parent', async () => {
    await run(async (db, runtime) => {
      expect(
        await db.Person.where({ id: 2 })
          .include('bugs')
          .include('features', (f) => f.orderBy((row) => row.id.asc()))
          .updateFirst({
            features: (f) => f.create({ title: 'Sync', code: 'sync', priority: 9 }),
            bugs: (b) => b.create([{ title: 'Freeze', severity: 'low' }]),
          }),
      ).toEqual({
        id: 2,
        name: 'Grace',
        bugs: [
          { id: expect.any(Number), title: 'Freeze', type: 'bug', severity: 'low', assigneeId: 2 },
        ],
        features: [
          search,
          {
            id: expect.any(Number),
            title: 'Sync',
            type: 'feature',
            code: 'sync',
            priority: 9,
            assigneeId: 2,
          },
        ],
      });
      expect((await storedIds(runtime)).tasks).toHaveLength(8);
    });
  });

  test('nested create on the side that holds the key, by the own key of the variant', async () => {
    await run(async (db) => {
      expect(
        await db.Release.include('feature', (f) => f.select('title')).create({
          id: 3,
          name: 'August',
          feature: (f) => f.create({ title: 'Sync', code: 'sync', priority: 9 }),
        }),
      ).toEqual({ id: 3, name: 'August', featureCode: 'sync', feature: { title: 'Sync' } });
    });
  });

  test("a create takes callbacks on the variant's own relations, on both sides of the key", async () => {
    await run(async (db) => {
      const byId = { id: expect.any(Number) };
      expect(
        await db.Bug.include('assignee').create({
          title: 'Freeze',
          severity: 'low',
          assignee: (p) => p.connect({ id: 2 }),
        }),
      ).toEqual({
        ...byId,
        title: 'Freeze',
        type: 'bug',
        severity: 'low',
        assigneeId: 2,
        assignee: { id: 2, name: 'Grace' },
      });
      expect(
        await db.Feature.select('code', 'assigneeId')
          .include('releases')
          .create({
            title: 'Sync',
            code: 'sync',
            priority: 9,
            assignee: (p) => p.create({ id: 3, name: 'Alan' }),
            releases: (r) => r.create([{ id: 3, name: 'August' }]),
          }),
      ).toEqual({
        code: 'sync',
        assigneeId: 3,
        releases: [{ id: 3, name: 'August', featureCode: 'sync' }],
      });
      await db.Person.where({ id: 2 }).updateFirst({
        features: (f) =>
          f.create({
            title: 'Print',
            code: 'print',
            priority: 1,
            releases: (r) => r.connect({ id: 2 }),
          }),
      });
      await db.Release.where({ id: 1 }).updateFirst({
        feature: (f) =>
          f.create({
            title: 'Share',
            code: 'share',
            priority: 2,
            assignee: (p) => p.connect({ id: 1 }),
          }),
      });
      expect(
        await db.Release.orderBy((r) => r.id.asc())
          .select('id')
          .include('feature', (f) => f.select('title', 'assigneeId'))
          .all(),
      ).toEqual([
        { id: 1, feature: { title: 'Share', assigneeId: 1 } },
        { id: 2, feature: { title: 'Print', assigneeId: 2 } },
        { id: 3, feature: { title: 'Sync', assigneeId: 3 } },
      ]);
    });
  });

  test('nested connect and disconnect move only rows of the variant', async () => {
    await run(async (db, runtime) => {
      const grace = db.Person.where({ id: 2 });
      await grace.updateFirst({ features: (f) => f.connect([{ code: 'dark' }, { id: 4 }]) });
      expect(await assignees(runtime)).toEqual([
        { id: 3, assignee: 2 },
        { id: 4, assignee: 2 },
        { id: 5, assignee: 2 },
      ]);
      await grace.updateFirst({ features: (f) => f.disconnect([{ id: 3 }]) });
      expect(await assignees(runtime)).toEqual([
        { id: 3, assignee: null },
        { id: 4, assignee: 2 },
        { id: 5, assignee: 2 },
      ]);
      await grace.updateFirst({ features: (f) => f.disconnect() });
      await grace.updateFirst({ bugs: (b) => b.connect([{ id: 2 }, { id: 6 }]) });
      expect(await assignees(runtime)).toEqual([
        { id: 3, assignee: null },
        { id: 4, assignee: null },
        { id: 5, assignee: null },
      ]);
      expect(
        await runtime.query('select id from tasks where bug_assignee_id = 2 order by id'),
      ).toEqual([{ id: 2 }]);
      expect(await storedIds(runtime)).toEqual(byId);
    });
  });

  test('nested updates and deletes change both tables of the related rows of the variant', async () => {
    await run(async (db, runtime) => {
      const ada = db.Person.where({ id: 1 });
      await ada.updateFirst({
        features: (f) =>
          f.where({ title: 'Export' }).updateAll({ title: 'Export CSV', priority: 7 }),
      });
      await ada.updateFirst({
        features: (f) => f.updateAll((row) => ({ title: row.title })),
      });
      await ada.updateFirst({ features: (f) => f.where({ id: 5 }).updateAll({ priority: 0 }) });
      expect(await db.Feature.orderBy((f) => f.id.asc()).all()).toEqual([
        darkMode,
        { ...exporting, title: 'Export CSV', priority: 7 },
        search,
      ]);
      await ada.updateFirst({ features: (f) => f.where({ priority: 7 }).deleteAll() });
      expect(await storedIds(runtime)).toEqual({ tasks: [1, 2, 3, 5, 6], features: [3, 5] });
      await runtime.query('update releases set feature_code = null');
      await ada.updateFirst({ features: (f) => f.deleteAll(), bugs: (b) => b.deleteAll() });
      expect(await storedIds(runtime)).toEqual({ tasks: [2, 5, 6], features: [5] });
    });
  });

  test('a to-one relation by the own key of the variant updates, unlinks and deletes its row', async () => {
    await run(async (db, runtime) => {
      const june = db.Release.where({ id: 1 });
      await june.updateFirst({
        feature: (f) => f.updateFirst({ title: 'Dark theme', priority: 5 }),
      });
      expect(await db.Feature.first({ id: 3 })).toEqual({
        ...darkMode,
        title: 'Dark theme',
        priority: 5,
      });
      await june.updateFirst({ feature: (f) => f.where({ priority: 1 }).deleteFirst() });
      expect(await storedIds(runtime)).toEqual(byId);
      await june.updateFirst({ feature: (f) => f.deleteFirst() });
      expect(await storedIds(runtime)).toEqual({ tasks: [1, 2, 4, 5, 6], features: [4, 5] });
      expect(await db.Release.first({ id: 1 })).toEqual({ id: 1, name: 'June', featureCode: null });
    });
  });

  test('disconnect is refused when the key of the variant is required, naming the variant', async () => {
    await run(async (db, runtime) => {
      const ada = db.Person.where({ id: 1 });
      await insertStory(runtime);
      await expect(
        ada.updateFirst({
          // @ts-expect-error authorId is required on Story
          stories: (s) => s.disconnect(),
        }),
      ).rejects.toMatchObject({
        code: 'ORM.OPERATION_UNSUPPORTED',
        meta: { reason: 'required-foreign-key', model: 'Story', fields: ['authorId'] },
      });
      expect(await runtime.query('select author_id from stories')).toEqual([{ author_id: 1 }]);
    });
  });

  test('unlinking is refused when a field of the key is required on a variant in the base table', async () => {
    await run(async (db, runtime) => {
      await runtime.query('insert into depots (city, code) values (5, 6)');
      await runtime.query(
        "insert into tasks (id, title, type, city, depot_code) values (7, 'Post office', 'errand', 5, 6)",
      );
      const errand = db.Errand.where({ id: 7 });
      const refusal = {
        code: 'ORM.OPERATION_UNSUPPORTED',
        meta: { reason: 'required-foreign-key', model: 'Errand', fields: ['city'] },
      };
      await expect(
        errand.updateFirst({
          title: 'Bank',
          // @ts-expect-error city is required on Errand
          depot: (d) => d.disconnect(),
        }),
      ).rejects.toMatchObject(refusal);
      await expect(
        db.Task.variant('errand')
          .where({ id: 7 })
          .updateFirst({
            // @ts-expect-error city is required on Errand
            depot: (d) => d.disconnect([{ city: 5, code: 6 }]),
          }),
      ).rejects.toMatchObject(refusal);
      await expect(
        errand.updateFirst({
          // @ts-expect-error city is required on Errand
          depot: (d) => d.deleteFirst(),
        }),
      ).rejects.toMatchObject(refusal);
      await expect(
        db.Depot.where({ city: 5, code: 6 }).updateFirst({
          // @ts-expect-error city is required on Errand
          errands: (e) => e.disconnect(),
        }),
      ).rejects.toMatchObject(refusal);
      await expect(
        db.Depot.where({ city: 5, code: 6 }).updateFirst({
          // @ts-expect-error city is required on Errand
          errands: (e) => e.disconnect([{ id: 7 }]),
        }),
      ).rejects.toMatchObject(refusal);
      expect(
        await runtime.query(
          "select id, title, city, depot_code as depot from tasks where type = 'errand'",
        ),
      ).toEqual([{ id: 7, title: 'Post office', city: 5, depot: 6 }]);
    });
  });

  test('update data that sets the key linking the variant to the parent is refused', async () => {
    await run(async (db, runtime) => {
      const before = await assignees(runtime);
      await expect(
        db.Person.where({ id: 1 }).updateFirst({
          // @ts-expect-error assigneeId links the features to the person
          features: (f) => f.updateAll({ assigneeId: 2 }),
        }),
      ).rejects.toMatchObject({
        code: 'ORM.ARGUMENT_INVALID',
        meta: { problem: 'parent-link-column', fields: ['assigneeId'] },
      });
      expect(await assignees(runtime)).toEqual(before);
    });
  });

  test('connect writes the own key of the variant, not the base column of the same name', async () => {
    await run(async (db, runtime) => {
      await insertStory(runtime);
      await runtime.query('insert into chapters (id, story_slug) values (1, null)');
      await db.Chapter.where({ id: 1 }).updateFirst({ story: (s) => s.connect({ id: 7 }) });
      expect(await runtime.query('select story_slug from chapters')).toEqual([
        { story_slug: 'sign-in' },
      ]);
    });
  });

  describe('select on a variant whose own column has the name of a base column', () => {
    test('returns only the selected fields', async () => {
      await run(async (db, runtime) => {
        await insertStory(runtime);
        expect({
          own: await db.Story.select('slug').all(),
          base: await db.Story.select('title').all(),
          both: await db.Story.select('title', 'slug').all(),
          narrowed: await db.Task.variant('story').select('slug').all(),
          notNarrowed: await db.Task.where({ id: 7 }).select('title').all(),
        }).toEqual({
          own: [{ slug: 'sign-in' }],
          base: [{ title: 'Sign in' }],
          both: [{ title: 'Sign in', slug: 'sign-in' }],
          narrowed: [{ slug: 'sign-in' }],
          notNarrowed: [{ title: 'Sign in' }],
        });
      });
    });

    test('returns only the selected fields in an include and beside one', async () => {
      await run(async (db, runtime) => {
        await insertStory(runtime);
        await runtime.query("insert into chapters (id, story_slug) values (1, 'sign-in')");
        const ada = db.Person.where({ id: 1 }).select('id');
        const chapters = [{ id: 1 }];
        expect({
          own: await ada.include('stories', (s) => s.select('slug')).all(),
          base: await ada.include('stories', (s) => s.select('title')).all(),
          distinct: await ada
            .include('stories', (s) =>
              s
                .distinct('slug')
                .select('slug')
                .include('chapters', (c) => c.select('id')),
            )
            .all(),
          ownBeside: await db.Story.select('slug')
            .include('chapters', (c) => c.select('id'))
            .all(),
          unselectedKey: await db.Story.select('points')
            .include('author', (a) => a.select('name'))
            .all(),
          baseBeside: await db.Story.select('title')
            .include('chapters', (c) => c.select('id'))
            .all(),
        }).toEqual({
          own: [{ id: 1, stories: [{ slug: 'sign-in' }] }],
          base: [{ id: 1, stories: [{ title: 'Sign in' }] }],
          distinct: [{ id: 1, stories: [{ slug: 'sign-in', chapters }] }],
          ownBeside: [{ slug: 'sign-in', chapters }],
          unselectedKey: [{ points: 3, author: { name: 'Ada' } }],
          baseBeside: [{ title: 'Sign in', chapters }],
        });
      });
    });

    test('an update returns only the selected fields', async () => {
      await run(async (db, runtime) => {
        await insertStory(runtime);
        expect(await db.Story.where({ id: 7 }).select('slug').updateFirst({ points: 5 })).toEqual({
          slug: 'sign-in',
        });
      });
    });
  });

  test('nothing is written for a variant under a parent that onConflict skips', async () => {
    await run(async (db, runtime) => {
      await runtime.query('insert into teams (id) values (1)');
      await runtime.query('insert into members (id, team_id) values (1, 1)');
      await db.Team.where({ id: 1 }).updateFirst({
        members: (members) =>
          members.create(
            [
              {
                id: 1,
                audits: (a) =>
                  a.create({ title: 'Under a skipped member', notes: (n) => n.create({ id: 1 }) }),
              },
              {
                id: 2,
                audits: (a) =>
                  a.create({ title: 'Under a new member', notes: (n) => n.create({ id: 2 }) }),
              },
            ],
            { onConflict: 'skip' },
          ),
      });
      expect(
        await runtime.query(
          "select t.title, a.member_id as member from tasks t left join audits a on a.id = t.id where t.type = 'audit' order by t.id",
        ),
      ).toEqual([{ title: 'Under a new member', member: 2 }]);
      expect(await runtime.query('select id from notes')).toEqual([{ id: 2 }]);
    });
  });

  describe('a required foreign key of the variant', () => {
    const errand = { title: 'Post office' };
    const story = { title: 'Sign up', slug: 'sign-up', points: 2 };

    async function written(runtime: PgIntegrationRuntime) {
      return {
        errands: await runtime.query(
          "select title, city, depot_code as depot from tasks where type = 'errand' order by id",
        ),
        stories: await runtime.query(
          'select tasks.title, stories.title as slug, author_id as author from stories join tasks using (id) order by id',
        ),
      };
    }

    const rowsOf = (person: number) => ({
      errands: [{ title: 'Post office', city: 5, depot: 6 }],
      stories: [{ title: 'Sign up', slug: 'sign-up', author: person }],
    });

    test('may come from connect on the relation', async () => {
      await run(async (db, runtime) => {
        await runtime.query('insert into depots (city, code) values (5, 6)');
        await db.Errand.create({ ...errand, depot: (d) => d.connect({ city: 5, code: 6 }) });
        await db.Story.create({ ...story, author: (a) => a.connect({ id: 2 }) });
        expect(await written(runtime)).toEqual(rowsOf(2));
      });
    });

    test('may come from create on the relation', async () => {
      await run(async (db, runtime) => {
        await db.Errand.create({ ...errand, depot: (d) => d.create({ city: 5, code: 6 }) });
        await db.Story.create({ ...story, author: (a) => a.create({ id: 8, name: 'Lin' }) });
        expect(await written(runtime)).toEqual(rowsOf(8));
      });
    });

    test('may come from the parent of a nested create', async () => {
      await run(async (db, runtime) => {
        await db.Depot.create({ city: 5, code: 6, errands: (e) => e.create(errand) });
        await db.Person.where({ id: 2 }).updateFirst({ stories: (s) => s.create(story) });
        expect(await written(runtime)).toEqual(rowsOf(2));
      });
    });

    test('may come from a relation of a row a nested create links to', async () => {
      await run(async (db, runtime) => {
        await db.Chapter.create({
          id: 1,
          story: (s) => s.create({ ...story, author: (a) => a.connect({ id: 2 }) }),
        });
        expect((await written(runtime)).stories).toEqual(rowsOf(2).stories);
        expect(await runtime.query('select story_slug from chapters')).toEqual([
          { story_slug: 'sign-up' },
        ]);
      });
    });

    test('is refused when nothing supplies it, before anything is written', async () => {
      await run(async (db, runtime) => {
        await expect(db.Errand.create(errand as never)).rejects.toMatchObject({
          code: 'ORM.FIELD_REQUIRED',
          meta: { field: 'city', variant: 'errand' },
        });
        await expect(db.Story.create(story as never)).rejects.toMatchObject({
          code: 'ORM.FIELD_REQUIRED',
          meta: { field: 'authorId', variant: 'story' },
        });
        await expect(
          db.Story.create({
            ...story,
            tags: (t: { connect(c: object[]): unknown }) => t.connect([]),
          } as never),
        ).rejects.toMatchObject({ code: 'ORM.FIELD_REQUIRED', meta: { field: 'authorId' } });
        await expect(
          db.Person.where({ id: 2 }).updateFirst({
            stories: (s) => s.create({ title: 'Sign up', slug: 'sign-up' } as never),
          }),
        ).rejects.toMatchObject({ code: 'ORM.FIELD_REQUIRED', meta: { field: 'points' } });
        expect(await written(runtime)).toEqual({ errands: [], stories: [] });
      });
    });
  });

  test('variant() on the relation is refused', async () => {
    await run(async (db) => {
      const refused = expect.objectContaining({
        code: 'ORM.OPERATION_UNSUPPORTED',
        meta: expect.objectContaining({
          variant: 'feature',
          variantModel: 'Feature',
          reason: 'variant-already-selected',
        }),
      });
      // @ts-expect-error the variant is already selected
      expect(() => db.Person.include('features', (f) => f.variant('feature'))).toThrow(refused);
      await expect(
        db.Person.where({ id: 1 }).updateFirst({
          features: (f) =>
            (f as unknown as { variant(value: string): typeof f }).variant('feature').deleteAll(),
        }),
      ).rejects.toEqual(refused);
    });
  });
});

interface FeatureMutator {
  connect(criterion: object): unknown;
  create(row: object): unknown;
  disconnect(criteria?: readonly object[]): unknown;
}

interface RelatedToFeature {
  where(filter: object): {
    updateFirst(data: Record<string, (features: FeatureMutator) => unknown>): Promise<unknown>;
  };
}

/** Relations PSL does not accept yet: to Feature through a join table, and by the key it inherits. Their tables are those of the relations to Task. */
function withRelationsToInheritedKey(): Contract {
  const json = structuredClone(contractJson) as unknown as {
    domain: {
      namespaces: {
        public: {
          models: Record<string, { relations: Record<string, { to: { model: string } }> }>;
        };
      };
    };
  };
  const { models } = json.domain.namespaces.public;
  for (const [model, from, to] of [
    ['Tag', 'tasks', 'features'],
    ['Note', 'task', 'feature'],
  ] as const) {
    const relations = models[model]?.relations;
    const relation = relations?.[from];
    if (relations === undefined || relation === undefined) throw new Error(`${model}.${from}`);
    relations[to] = { ...relation, to: { ...relation.to, model: 'Feature' } };
  }
  return new PostgresContractSerializer().deserializeContract<Contract>(json);
}

describe('integration/variant-collections relations PSL does not accept yet', () => {
  const patched = withRelationsToInheritedKey();
  const sync = { title: 'Sync', code: 'sync', priority: 9 };

  async function withClient(
    fn: (
      db: { readonly Tag: RelatedToFeature; readonly Note: RelatedToFeature },
      runtime: PgIntegrationRuntime,
    ) => Promise<void>,
  ): Promise<void> {
    await withRows(async (runtime) => {
      await runtime.query("insert into tags (id, name) values (1, 'ui')");
      await runtime.query('insert into notes (id, task_id) values (1, null)');
      const db = orm({ runtime, context: contextFor(patched, 'join') }).public;
      await fn(db as unknown as { Tag: RelatedToFeature; Note: RelatedToFeature }, runtime);
    });
  }

  test('through a join table, connect, create and disconnect write links to features only', async () => {
    await withClient(async ({ Tag }, runtime) => {
      const ui = Tag.where({ id: 1 });
      const links = () => runtime.query('select task_id, tag_id from task_tags order by task_id');
      await ui.updateFirst({ features: (f) => f.connect({ code: 'dark' }) });
      await ui.updateFirst({ features: (f) => f.create(sync) });
      expect(await links()).toEqual([
        { task_id: 3, tag_id: 1 },
        { task_id: 7, tag_id: 1 },
      ]);
      await expect(ui.updateFirst({ features: (f) => f.connect({ id: 1 }) })).rejects.toMatchObject(
        { code: 'ORM.RELATION_ROW_MISSING' },
      );
      await ui.updateFirst({ features: (f) => f.disconnect([{ id: 3 }]) });
      expect(await links()).toEqual([{ task_id: 7, tag_id: 1 }]);
      expect((await storedIds(runtime)).features).toEqual([3, 4, 5, 7]);
    });
  });

  test('by the inherited key, connect, create and disconnect write the id of a feature only', async () => {
    await withClient(async ({ Note }, runtime) => {
      const note = Note.where({ id: 1 });
      const linked = () => runtime.query('select task_id from notes');
      await note.updateFirst({ feature: (f) => f.connect({ code: 'export' }) });
      expect(await linked()).toEqual([{ task_id: 4 }]);
      await note.updateFirst({ feature: (f) => f.disconnect() });
      expect(await linked()).toEqual([{ task_id: null }]);
      await note.updateFirst({ feature: (f) => f.create(sync) });
      expect(await linked()).toEqual([{ task_id: 7 }]);
      await expect(
        note.updateFirst({ feature: (f) => f.connect({ id: 1 }) }),
      ).rejects.toMatchObject({ code: 'ORM.RELATION_ROW_MISSING' });
      expect(await linked()).toEqual([{ task_id: 7 }]);
    });
  });
});
