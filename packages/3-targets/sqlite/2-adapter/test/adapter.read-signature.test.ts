import { afterEach, describe, expect, it } from 'vitest';
import { createSqliteAdapter } from '../src/core/adapter';
import { memoryDatabase } from './helpers/memory-database';
import { PRISMA_TABLES_SQL, RELEASE_CANDIDATE_TABLES_SQL } from './helpers/prisma-tables';

describe('runtime SQLite adapter readSignature', () => {
  const adapter = createSqliteAdapter();
  let database = memoryDatabase();

  afterEach(() => {
    database.close();
    database = memoryDatabase();
  });

  it("reads no-table when neither prisma_signatures nor the release candidates' _prisma_marker exists", async () => {
    const result = await adapter.profile.readSignature(database.queryable);

    expect(result).toEqual({ kind: 'no-table' });
  });

  it("reads earlier-contract when the release candidates' _prisma_marker exists", async () => {
    database.db.exec(RELEASE_CANDIDATE_TABLES_SQL);

    const result = await adapter.profile.readSignature(database.queryable);

    expect(result).toEqual({ kind: 'earlier-contract' });
  });

  it('reports a prisma_signatures that lacks a column the read selects as a failed read', async () => {
    database.db.exec(`
      CREATE TABLE prisma_signatures (
        space TEXT NOT NULL PRIMARY KEY,
        core_hash TEXT NOT NULL,
        profile_hash TEXT NOT NULL,
        invariants TEXT NOT NULL DEFAULT '[]'
      )
    `);

    await expect(adapter.profile.readSignature(database.queryable)).rejects.toMatchObject({
      code: 'CONTRACT.SIGNATURE_READ_FAILED',
      message: 'Could not read the contract signature',
      why: expect.stringMatching(
        /no such column.*\. Could not read the contract signature at prisma_signatures for space "app"\.$/,
      ),
      nextActions: [
        {
          kind: 'user-choice',
          label: 'Verify read permissions, connectivity, and locks, then retry.',
        },
      ],
      meta: { spaceId: 'app' },
    });
  });

  it('reads absent when prisma_signatures holds no row for the application space', async () => {
    database.db.exec(PRISMA_TABLES_SQL);

    const result = await adapter.profile.readSignature(database.queryable);

    expect(result).toEqual({ kind: 'absent' });
  });

  it("reads the application space's row as a present signature", async () => {
    database.db.exec(PRISMA_TABLES_SQL);
    database.db.exec(`
      INSERT INTO prisma_signatures (space, core_hash, profile_hash, invariants, signed_at)
      VALUES ('app', 'core', 'profile', '["inv-1"]', '2026-04-30T00:00:00.000Z')
    `);

    const result = await adapter.profile.readSignature(database.queryable);

    expect(result).toEqual({
      kind: 'present',
      record: {
        storageHash: 'core',
        profileHash: 'profile',
        updatedAt: new Date('2026-04-30T00:00:00.000Z'),
        invariants: ['inv-1'],
      },
    });
  });

  describe('of a corrupt row', () => {
    it('reports invariants that are not JSON', async () => {
      database.db.exec(PRISMA_TABLES_SQL);
      database.db.exec(`
        INSERT INTO prisma_signatures (space, core_hash, profile_hash, invariants)
        VALUES ('app', 'core', 'profile', 'not-an-array')
      `);

      await expect(adapter.profile.readSignature(database.queryable)).rejects.toMatchObject({
        code: 'CONTRACT.SIGNATURE_ROW_CORRUPT',
        message: 'Contract signature row is corrupt or incompatible',
        why: expect.stringMatching(
          /^Invalid contract signature row: invariants is not valid JSON: .* The prisma_signatures row for space "app" contains invalid data\.$/,
        ),
        nextActions: [
          {
            kind: 'user-choice',
            label:
              "Where the database's change policy permits reconcile, delete the row, then write a fresh signature with `{bin} db sign`, and the --db and --config that you gave, if any",
          },
          {
            kind: 'user-choice',
            label:
              "Where the database's change policy does not permit reconcile, report the row to whoever owns the database.",
          },
        ],
        meta: { spaceId: 'app' },
      });
    });

    it('reports invariants that are JSON but not a list of strings', async () => {
      database.db.exec(PRISMA_TABLES_SQL);
      database.db.exec(`
        INSERT INTO prisma_signatures (space, core_hash, profile_hash, invariants)
        VALUES ('app', 'core', 'profile', '{"inv": 1}')
      `);

      await expect(adapter.profile.readSignature(database.queryable)).rejects.toMatchObject({
        code: 'CONTRACT.SIGNATURE_ROW_CORRUPT',
        message: 'Contract signature row is corrupt or incompatible',
        why: expect.stringMatching(
          /^Invalid contract signature row: invariants must be an array.* The prisma_signatures row for space "app" contains invalid data\.$/,
        ),
        nextActions: [
          {
            kind: 'user-choice',
            label:
              "Where the database's change policy permits reconcile, delete the row, then write a fresh signature with `{bin} db sign`, and the --db and --config that you gave, if any",
          },
          {
            kind: 'user-choice',
            label:
              "Where the database's change policy does not permit reconcile, report the row to whoever owns the database.",
          },
        ],
        meta: { spaceId: 'app' },
      });
    });
  });
});
