import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import sqlite from '@internal/sqlite/runtime';
import { contractFromJson } from '@internal/sqlite/static';
import { join } from 'pathe';
import { afterAll, beforeAll, describe, it } from 'vitest';
import type { Contract } from './fixtures/sqlite/generated/contract';
import contractJson from './fixtures/sqlite/generated/contract.json' with { type: 'json' };
import type { Contract as ContractWithoutReturning } from './fixtures/sqlite-without-returning/generated/contract';
import contractWithoutReturningJson from './fixtures/sqlite-without-returning/generated/contract.json' with {
  type: 'json',
};
import { expectKnownFailure, outcomeOf } from './known-failure';
import { pushContract } from './push-sqlite';

const contract = contractFromJson<Contract>(contractJson);
const contractWithoutReturning = contractFromJson<ContractWithoutReturning>(
  contractWithoutReturningJson,
);

const cleanups: Array<() => Promise<void>> = [];

async function provision<TContract extends Contract | ContractWithoutReturning>(
  clientContract: TContract,
) {
  const directory = mkdtempSync(join(tmpdir(), 'orm-known-failures-'));
  const path = join(directory, 'test.db');
  await pushContract(path, contractJson);
  const db = sqlite({ contract: clientContract, path, verifyContractSignature: false });
  cleanups.push(async () => {
    await db.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return db;
}

function byId<Row extends { readonly id: number }>(rows: Iterable<Row>): Row[] {
  return [...rows].sort((left, right) => left.id - right.id);
}

let db: Awaited<ReturnType<typeof provision<Contract>>>;

/**
 * Gives the enclosing describe a fresh database in suite hooks: `it.fails` inverts a failing `beforeEach` into a pass, but a failing `beforeAll` fails the run.
 */
function useDatabase(): void {
  beforeAll(async () => {
    db = await provision(contract);
  });
  afterAll(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) {
      await cleanup();
    }
  });
}

// Vitest retries an `it.fails` test whose body throws, before it inverts the result. A retry would run the call again on the rows the first attempt changed, and get another outcome.
describe('SQLite ORM calls known to fail', { retry: 0 }, () => {
  describe('select before create on a variant', () => {
    useDatabase();

    it.fails('returns only the selected fields of a variant stored in its own table', async () => {
      await expectKnownFailure(
        () =>
          db.orm.Task.variant('feature')
            .select('id', 'title')
            .create({ id: 2, title: 'Dark mode', priority: 3 }),
        {
          today: {
            value: { id: 2, title: 'Dark mode', kind: 'feature', priority: 3, projectId: null },
          },
          expected: { value: { id: 2, title: 'Dark mode' } },
        },
      );
    });
  });

  describe('create on a variant with a relation callback', () => {
    useDatabase();

    beforeAll(async () => {
      await db.orm.Project.createAndCount([{ id: 1 }]);
    });

    it.fails('stores a variant in its own table', async () => {
      await expectKnownFailure(
        () =>
          db.orm.Task.variant('feature').create({
            id: 2,
            title: 'Dark mode',
            priority: 3,
            project: (project) => project.connect({ id: 1 }),
          }),
        {
          today: { error: 'ORM.FIELD_UNKNOWN' },
          expected: {
            value: { id: 2, title: 'Dark mode', kind: 'feature', priority: 3, projectId: 1 },
          },
        },
      );
    });
  });

  describe('upsert on a variant whose key a row of another variant holds', () => {
    useDatabase();

    beforeAll(async () => {
      await db.orm.Task.variant('bug').create({ id: 1, title: 'Crash', severity: 'high' });
    });

    it.fails('is refused and leaves that row unchanged', async () => {
      await expectKnownFailure(
        async () => ({
          upserted: await outcomeOf(() =>
            db.orm.Task.variant('chore')
              .select('id', 'title', 'kind')
              .upsert({
                create: { id: 1, title: 'Dishes', effort: 2 },
                update: { title: 'Dishes' },
                conflictOn: ['id'],
              }),
          ),
          stored: await db.orm.Task.select('id', 'title', 'kind').all(),
        }),
        {
          today: {
            value: {
              upserted: { value: { id: 1, title: 'Dishes', kind: 'bug' } },
              stored: [{ id: 1, title: 'Dishes', kind: 'bug' }],
            },
          },
          expected: {
            value: {
              upserted: { error: 'ORM.VARIANT_KEY_CONFLICT' },
              stored: [{ id: 1, title: 'Crash', kind: 'bug' }],
            },
          },
        },
      );
    });
  });

  describe('updateFirst whose filter its own nested write stops matching', () => {
    useDatabase();

    beforeAll(async () => {
      await db.orm.Person.createAndCount([{ id: 41, managerId: null }]);
    });

    it.fails('updates the record it found', async () => {
      await expectKnownFailure(
        async () => ({
          updated: await outcomeOf(() =>
            db.orm.Person.whereUnique({ id: 41 })
              .where((person) => person.reports.every((report) => report.id.lt(100)))
              .select('id', 'managerId')
              .updateFirst({
                manager: (manager) =>
                  manager.create({ id: 200, manager: (above) => above.connect({ id: 41 }) }),
              }),
          ),
          people: await db.orm.Person.select('id', 'managerId')
            .orderBy((person) => person.id.asc())
            .all(),
        }),
        {
          today: {
            value: {
              updated: { value: null },
              people: [
                { id: 41, managerId: null },
                { id: 200, managerId: 41 },
              ],
            },
          },
          expected: {
            value: {
              updated: { value: { id: 41, managerId: 200 } },
              people: [
                { id: 41, managerId: 200 },
                { id: 200, managerId: 41 },
              ],
            },
          },
        },
      );
    });
  });

  describe('a row another row of the same call changes', () => {
    describe('deleteAll', () => {
      useDatabase();

      const people = [
        { id: 1, managerId: null },
        { id: 2, managerId: 1 },
      ];
      let dbWithoutReturning: Awaited<ReturnType<typeof provision<ContractWithoutReturning>>>;

      beforeAll(async () => {
        dbWithoutReturning = await provision(contractWithoutReturning);
        await db.orm.Person.createAndCount(people);
        await dbWithoutReturning.orm.Person.createAndCount(people);
      });

      it.fails('is returned the same with and without RETURNING', async () => {
        await expectKnownFailure(
          async () => ({
            withReturning: byId(
              await db.orm.Person.where((person) => person.id.in([1, 2]))
                .select('id', 'managerId')
                .deleteAll(),
            ),
            withoutReturning: byId(
              await dbWithoutReturning.orm.Person.where((person) => person.id.in([1, 2]))
                .select('id', 'managerId')
                .deleteAll(),
            ),
          }),
          {
            today: {
              value: {
                withReturning: [
                  { id: 1, managerId: null },
                  { id: 2, managerId: null },
                ],
                withoutReturning: people,
              },
            },
            expected: { value: { withReturning: people, withoutReturning: people } },
          },
        );
      });
    });

    describe('updateFirst', () => {
      useDatabase();

      beforeAll(async () => {
        await db.orm.Person.createAndCount([{ id: 4, managerId: null }]);
      });

      it.fails('is returned as the table holds it', async () => {
        await expectKnownFailure(
          async () => ({
            updated: await db.orm.Person.whereUnique({ id: 4 })
              .select('id', 'managerId')
              .updateFirst({ id: 21, managerId: 4 }),
            stored: await db.orm.Person.select('id', 'managerId').all(),
          }),
          {
            today: {
              value: {
                updated: { id: 21, managerId: 4 },
                stored: [{ id: 21, managerId: 21 }],
              },
            },
            expected: {
              value: {
                updated: { id: 21, managerId: 21 },
                stored: [{ id: 21, managerId: 21 }],
              },
            },
          },
        );
      });
    });
  });
});
