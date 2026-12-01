import { describe, expect, it } from 'vitest';
import {
  createReturningUsersCollection,
  timeouts,
  withCollectionRuntime,
} from './integration-helpers';

const rows = Array.from({ length: 22_000 }, (_, index) => ({
  id: index + 1,
  name: `User ${index + 1}`,
  email: `user-${index + 1}@example.com`,
}));

describe('bulk insert batches', () => {
  it(
    'returns every row when the input exceeds the PostgreSQL bind parameter limit',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime).select('id', 'name', 'email');
        const created = await users.createAll(rows);

        expect(created.sort((a, b) => a.id - b.id)).toEqual(rows);
        const inserts = runtime.executions.filter(({ sql }) => sql.startsWith('INSERT'));
        expect(inserts.length).toBeGreaterThan(1);
        expect(inserts.every(({ params }) => params.length <= 65_535)).toBe(true);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'rolls back earlier batches when a later row violates a unique constraint',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime);

        await expect(users.createAndCount([...rows, rows[0]!])).rejects.toThrow(/duplicate key/);
        expect(await users.select('id').all()).toEqual([]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'counts only inserted rows when conflicts span several batches',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime);

        expect(await users.createAndCount([...rows, ...rows], { onConflict: 'skip' })).toBe(
          rows.length,
        );
        expect(
          await users
            .select('id')
            .orderBy((user) => user.id.asc())
            .all(),
        ).toEqual(rows.map(({ id }) => ({ id })));
      });
    },
    timeouts.spinUpPpgDev,
  );
});
