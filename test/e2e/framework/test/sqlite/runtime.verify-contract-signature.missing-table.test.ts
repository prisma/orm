import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { UNBOUND_NAMESPACE_ID } from '@prisma/orm-framework/contract/types';
import { sql as sqlBuilder } from '@prisma/orm-sqlite/builder/runtime';
import type { Db } from '@prisma/orm-sqlite/builder/types';
import type { RuntimeLog } from '@prisma/orm-sqlite/components/runtime';
import type { QueryableRuntime } from '@prisma/orm-sqlite/family-runtime';
import sqlite from '@prisma/orm-sqlite/runtime';
import { SqliteContractSerializer } from '@prisma/orm-sqlite/target/runtime';
import { timeouts } from '@repo/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Contract } from './fixtures/generated/contract.d';

const __dirname = dirname(fileURLToPath(import.meta.url));
const contractJsonPath = resolve(__dirname, 'fixtures/generated/contract.json');

interface Harness {
  readonly db: Db<Contract>;
  readonly runtime: QueryableRuntime;
  readonly cleanup: () => Promise<void>;
}

async function buildHarness(log: RuntimeLog): Promise<Harness> {
  const contractJson = JSON.parse(readFileSync(contractJsonPath, 'utf-8')) as unknown;
  const contract = new SqliteContractSerializer().deserializeContract(contractJson) as Contract;

  const testDir = mkdtempSync(join(tmpdir(), 'prisma-sqlite-verify-contract-signature-'));
  const dbPath = join(testDir, 'test.db');

  // Deliberately skip `prisma_signatures` — exercises the
  // attached-to-uninitialised-DB scenario.
  const rawDb = new DatabaseSync(dbPath);
  rawDb.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      invited_by_id INTEGER
    )
  `);
  rawDb.exec(`
    INSERT INTO users (id, name, email, invited_by_id)
    VALUES (1, 'Alice', 'alice@example.com', NULL)
  `);
  rawDb.close();

  const client = sqlite({ contract, path: dbPath, log });
  const runtime = await client.connect();
  const db = sqlBuilder<Contract>({
    context: client.context,
    rawCodecInferer: client.stack.adapter.rawCodecInferer,
  });

  return {
    db,
    runtime,
    async cleanup() {
      await client.close();
      try {
        rmSync(testDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    },
  };
}

describe('sqlite runtime verify-contract-signature: missing signature table', {
  timeout: timeouts.databaseOperation,
}, () => {
  let harness: Harness | undefined;

  beforeEach(() => {
    harness = undefined;
  });

  afterEach(async () => {
    if (harness) {
      await harness.cleanup();
    }
  });

  it('logs warn and proceeds when the signature table is absent', async () => {
    const contractJson = JSON.parse(readFileSync(contractJsonPath, 'utf-8')) as unknown;
    const contract = new SqliteContractSerializer().deserializeContract(contractJson) as Contract;
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() } satisfies RuntimeLog;

    harness = await buildHarness(log);

    const rows = await harness.runtime
      .query(harness.db[UNBOUND_NAMESPACE_ID].users.select('id').build())
      .toArray();

    expect(rows.map((r) => r.id)).toEqual([1]);
    expect(log.warn).toHaveBeenCalledOnce();
    expect(log.warn).toHaveBeenCalledWith({
      code: 'CONTRACT.SIGNATURE_MISSING',
      scope: 'contract-signature-verification',
      expected: {
        storageHash: contract.storage.storageHash,
        profileHash: contract.profileHash ?? null,
      },
      actual: null,
      message: 'Contract signature not found in database',
    });
  });
});
