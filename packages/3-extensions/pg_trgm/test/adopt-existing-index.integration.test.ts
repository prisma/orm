/**
 * A database that already has a trigram index, as a Prisma 7 project or a hand-written migration left it. `contract infer` writes the index without its operator class; a contract with the expression form replaces it once, and then plans nothing.
 */

import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { contract } from './fixtures/contract';
import { controlClient } from './helpers/control';

describe('a trigram index created outside Prisma 8', { concurrent: false }, () => {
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
});
