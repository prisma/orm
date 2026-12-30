/**
 * `contract infer` writes a trigram index without its operator class. An index Prisma 8 did not create is replaced once by the expression form under `db update`, and left in place by `db init`. An index Prisma 8 created keeps its name, so the expression form plans nothing.
 */

import {
  defineContract,
  extension,
  postgres18,
  postgresDriver,
} from '@internal/postgres/contract-builder';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { contract, postContract } from './fixtures/contract';
import { controlClient } from './helpers/control';

describe('a trigram index created outside Prisma 8', {
  concurrent: false,
  timeout: timeouts.spinUpPpgDev,
}, () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let control: Awaited<ReturnType<typeof controlClient>>;

  beforeEach(async () => {
    database = await createDevDatabase();
    await withClient(database.connectionString, async (client) => {
      await client.query('CREATE EXTENSION pg_trgm');
      await client.query('CREATE TABLE post (id int4 PRIMARY KEY, title text NOT NULL, body text)');
      await client.query('CREATE INDEX post_title_idx ON post USING gin (title gin_trgm_ops)');
    });
    control = await controlClient(database.connectionString);
  }, timeouts.spinUpPpgDev);

  afterEach(async () => {
    await control?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  it('is inferred without its operator class', async () => {
    const psl = await control.inferredPsl();

    expect(psl).toContain('@@index([title], map: "post_title_idx", type: "gin")');
  });

  it('is replaced once by the expression form, which then plans nothing', async () => {
    const update = await control.applyUpdate(contract);
    if (!update.ok) expect.unreachable(JSON.stringify(update.failure, null, 2));
    const second = await control.planUpdate(contract);
    if (!second.ok) expect.unreachable(JSON.stringify(second.failure, null, 2));

    expect({
      applied: update.value.plan.operations.map((operation) => operation.label),
      secondPlan: second.value.plan.operations,
    }).toEqual({
      applied: [
        'Drop index "post_title_idx"',
        expect.stringMatching(/^Create index "post_body_trgm_[0-9a-f]{8}" on "post"$/),
        expect.stringMatching(/^Create index "post_title_trgm_[0-9a-f]{8}" on "post"$/),
      ],
      secondPlan: [],
    });
  });

  it('stays in place beside the expression form under db init, which does not drop indexes', async () => {
    const init = await control.dbInit(contract);
    if (!init.ok) expect.unreachable(JSON.stringify(init.failure, null, 2));

    expect(await indexNames(database.connectionString)).toEqual([
      expect.stringMatching(/^post_body_trgm_[0-9a-f]{8}$/),
      'post_pkey',
      'post_title_idx',
      expect.stringMatching(/^post_title_trgm_[0-9a-f]{8}$/),
    ]);
  });
});

describe('a trigram index Prisma 8 created', {
  concurrent: false,
  timeout: timeouts.spinUpPpgDev,
}, () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let control: Awaited<ReturnType<typeof controlClient>>;

  beforeEach(async () => {
    database = await createDevDatabase();
    control = await controlClient(database.connectionString);
    const init = await control.dbInit(contract);
    if (!init.ok) expect.unreachable(JSON.stringify(init.failure, null, 2));
  }, timeouts.spinUpPpgDev);

  afterEach(async () => {
    await control?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  it('is inferred with its hashed name, and the expression form with the same name plans nothing', async () => {
    const psl = await control.inferredPsl();
    const plan = await control.planUpdate(contract);
    if (!plan.ok) expect.unreachable(JSON.stringify(plan.failure, null, 2));

    expect(psl).toMatch(/@@index\(\[title\], map: "post_title_trgm_[0-9a-f]{8}", type: "gin"\)/);
    expect(plan.value.plan.operations).toEqual([]);
  });

  it('is renamed, not rebuilt, when the expression form names it differently', async () => {
    const renamed = postContract({
      extension: true,
      indexes: true,
      titleIndexName: 'post_title_search',
    });
    const plan = await control.planUpdate(renamed);
    if (!plan.ok) expect.unreachable(JSON.stringify(plan.failure, null, 2));

    expect(plan.value.plan.operations.map((operation) => operation.label)).toEqual([
      expect.stringMatching(
        /^Rename index "post_title_trgm_([0-9a-f]{8})" to "post_title_search_\1" on "post"$/,
      ),
    ]);
  });
});

/** The index line as `contract infer` writes it: a field list and `map:`, with no operator class. */
const inferredContract = defineContract(
  {
    requiredCapabilities: [...postgres18, ...postgresDriver],
    entities: [extension('pg_trgm')],
  },
  ({ field, model, type }) => ({
    models: {
      Post: model('Post', {
        fields: {
          id: field.column(type.Int()).id(),
          title: field.column(type.String()),
        },
      }).sql(({ cols, constraints }) => ({
        table: 'post',
        indexes: [
          constraints.index([cols.title], { map: 'post_title_idx', type: 'gin', options: {} }),
        ],
      })),
    },
  }),
);

describe('the trigram index line contract infer writes', {
  concurrent: false,
  timeout: timeouts.spinUpPpgDev,
}, () => {
  it('today cannot create the index on a new database', async () => {
    const database = await createDevDatabase();
    const control = await controlClient(database.connectionString);
    try {
      const init = await control.dbInit(inferredContract);

      expect(init.ok ? 'applied' : JSON.stringify(init.failure)).toContain(
        'data type text has no default operator class for access method',
      );
    } finally {
      await control.close();
      await database.close();
    }
  });
});

async function indexNames(connectionString: string) {
  return withClient(connectionString, async (client) => {
    const result = await client.query<{ indexname: string }>(
      "SELECT indexname FROM pg_indexes WHERE tablename = 'post' ORDER BY indexname",
    );
    return result.rows.map((row) => row.indexname);
  });
}
