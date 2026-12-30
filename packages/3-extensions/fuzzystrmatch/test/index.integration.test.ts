/**
 * The fuzzystrmatch functions are immutable, so an expression index on a code serves an equality on that code. The README's example indexes `dmetaphone("name")`.
 */

import postgres from '@internal/postgres/runtime';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fuzzystrmatch from '../src/exports/runtime';
import { personContract } from './fixtures/contract';
import { controlClient } from './helpers/control';

const contract = personContract({ extension: true, codeIndex: true });

function indexNames(node: unknown): readonly string[] {
  if (Array.isArray(node)) return node.flatMap(indexNames);
  if (node === null || typeof node !== 'object') return [];
  const record: Record<string, unknown> = { ...node };
  const own = typeof record['Index Name'] === 'string' ? [record['Index Name']] : [];
  return [...own, ...Object.values(record).flatMap(indexNames)];
}

describe('an index on a Double Metaphone code', {
  concurrent: false,
  timeout: timeouts.spinUpPpgDev,
}, () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let db: ReturnType<typeof postgres<typeof contract>>;
  let control: Awaited<ReturnType<typeof controlClient>>;
  let init: Awaited<ReturnType<typeof control.dbInit>>;

  beforeAll(async () => {
    database = await createDevDatabase();
    control = await controlClient(database.connectionString);
    init = await control.dbInit(contract);
    db = postgres({ contract, url: database.connectionString, extensions: [fuzzystrmatch] });
    await db.orm.public.Person.createAndCount([
      { id: 1, name: 'Smith', nickname: null },
      { id: 2, name: 'Schmidt', nickname: null },
    ]);
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await db?.close();
    await control?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  it('is created from the contract, verifies clean, and plans nothing more', async () => {
    if (!init.ok) expect.unreachable(JSON.stringify(init.failure, null, 2));
    const indexes = await withClient(database.connectionString, (client) =>
      client.query<{ indexdef: string }>(
        "SELECT indexdef FROM pg_indexes WHERE indexname LIKE 'person_name_dmetaphone%'",
      ),
    );
    const update = await control.planUpdate(contract);
    const verified = await control.verify(contract);
    if (!update.ok) expect.unreachable(JSON.stringify(update.failure, null, 2));
    if (!verified.ok) expect.unreachable(JSON.stringify(verified.failure, null, 2));

    expect({
      indexes: indexes.rows.map((row) => row.indexdef),
      secondPlan: update.value.plan.operations,
      issues: [...verified.value.schemaResults.values()].flatMap((result) => result.schema.issues),
    }).toEqual({
      indexes: [
        expect.stringMatching(
          /^CREATE INDEX person_name_dmetaphone_[0-9a-f]{8} ON public\.person USING btree \(dmetaphone\(name\)\)$/,
        ),
      ],
      secondPlan: [],
      issues: [],
    });
  });

  it('serves an equality on the code', async () => {
    const query = db.orm.public.Person.select('id').where((p, { fns }) =>
      fns.eq(fns.fuzzyDmetaphone(p.name), fns.fuzzyDmetaphone('Smithe')),
    );
    const rendered = db.toSql(query.prepared.all().plan);
    const explained = await withClient(database.connectionString, async (client) => {
      await client.query('BEGIN');
      try {
        await client.query('SET LOCAL enable_seqscan = off');
        const result = await client.query(`EXPLAIN (FORMAT JSON) ${rendered.sql}`, [
          ...rendered.params,
        ]);
        return indexNames(result.rows[0]['QUERY PLAN']);
      } finally {
        await client.query('ROLLBACK');
      }
    });

    expect({ rows: await query.all(), explained }).toEqual({
      rows: [{ id: 1 }],
      explained: [expect.stringMatching(/^person_name_dmetaphone_[0-9a-f]{8}$/)],
    });
  });
});
