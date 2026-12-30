import { PRISMA_CONTRACT_SPACE_ID } from '@internal/framework-components/control';
import type { AnyQueryAst } from '@internal/sql-relational-core/ast';
import { createSqliteBuiltinCodecLookup } from '@internal/target-sqlite/codecs';
import { afterEach, describe, expect, it } from 'vitest';
import { readSqliteSignature } from '../src/core/signature-read';
import { memoryDatabase } from './helpers/memory-database';
import { PRISMA_TABLES_SQL, RELEASE_CANDIDATE_TABLES_SQL } from './helpers/prisma-tables';
import { createTestSqliteControlAdapter } from './helpers/test-control-adapter';

const controlAdapter = createTestSqliteControlAdapter(createSqliteBuiltinCodecLookup());
const lower = (query: AnyQueryAst) => controlAdapter.lower(query, { contract: undefined });

describe("readSqliteSignature of the Prisma contract space's row", () => {
  let database = memoryDatabase();

  afterEach(() => {
    database.close();
    database = memoryDatabase();
  });

  it("reads no-table without looking for the release candidates' tables", async () => {
    database.db.exec(RELEASE_CANDIDATE_TABLES_SQL);

    const result = await readSqliteSignature(database.driver, lower, PRISMA_CONTRACT_SPACE_ID);

    expect({ result, statements: database.statements }).toEqual({
      result: { kind: 'no-table' },
      statements: ["SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1 COLLATE NOCASE"],
    });
  });

  it('reads absent from a prisma_signatures that lacks a column the row is read through', async () => {
    database.db.exec(`
      CREATE TABLE prisma_signatures (
        space TEXT NOT NULL PRIMARY KEY,
        core_hash TEXT NOT NULL,
        profile_hash TEXT NOT NULL
      )
    `);
    database.db.exec(
      `INSERT INTO prisma_signatures (space, core_hash, profile_hash) VALUES ('_prisma', 'core', 'profile')`,
    );

    const result = await readSqliteSignature(database.driver, lower, PRISMA_CONTRACT_SPACE_ID);

    expect({ result, statements: database.statements }).toEqual({
      result: { kind: 'absent' },
      statements: [
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1 COLLATE NOCASE",
        'SELECT name FROM pragma_table_info(?1)',
      ],
    });
  });

  it('reads the row through the columns every release keeps', async () => {
    database.db.exec(PRISMA_TABLES_SQL);
    database.db.exec(`
      INSERT INTO prisma_signatures (space, core_hash, profile_hash, invariants)
      VALUES ('_prisma', 'core', 'profile', '["a","b"]')
    `);

    const result = await readSqliteSignature(database.driver, lower, PRISMA_CONTRACT_SPACE_ID);

    expect({ result, statements: database.statements }).toEqual({
      result: {
        kind: 'present',
        record: {
          storageHash: 'core',
          profileHash: 'profile',
          updatedAt: expect.any(Date),
          invariants: ['a', 'b'],
        },
      },
      statements: [
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1 COLLATE NOCASE",
        'SELECT name FROM pragma_table_info(?1)',
        expect.stringMatching(
          /^SELECT "prisma_signatures"\."core_hash" AS "core_hash", "prisma_signatures"\."profile_hash" AS "profile_hash", "prisma_signatures"\."invariants" AS "invariants" FROM "prisma_signatures" WHERE/,
        ),
      ],
    });
  });
});
