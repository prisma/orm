import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { integerNumberColumn, textColumn } from '@internal/adapter-sqlite/column-types';
import {
  defineContract,
  field,
  model,
  sqlite3_38,
  sqliteDriver,
} from '@internal/sqlite/contract-builder';
import sqlite from '@internal/sqlite/runtime';
import { join } from 'pathe';
import { afterEach, describe, expect, it } from 'vitest';

const contract = defineContract({
  requiredCapabilities: [...sqlite3_38, ...sqliteDriver],
  models: {
    User: model('User', {
      fields: { id: field.column(integerNumberColumn).id(), name: field.column(textColumn) },
    }).sql({ table: 'users' }),
  },
});

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

async function openDatabase() {
  const directory = mkdtempSync(join(tmpdir(), 'prepared-undefined-'));
  const path = join(directory, 'test.db');
  const database = new DatabaseSync(path);
  database.exec(
    "create table users (id integer primary key, name text); insert into users values (1, 'Ada')",
  );
  database.close();
  const db = sqlite({ contract, path, verifyContractSignature: false });
  const runtime = await db.connect();
  cleanups.push(async () => {
    await db.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return { db, runtime };
}

describe('an ORM prepared statement run with a parameter bound to undefined', () => {
  it('is refused, and the statement still runs with a value', async () => {
    const { db, runtime } = await openDatabase();
    const prepared = await db.prepare({ id: 'sqlite/integer@1' }, (p) =>
      db.orm.User.where((user) => user.id.eq(p.id))
        .select('id', 'name')
        .prepared.first(),
    );

    await expect(
      prepared.query(runtime, { id: undefined } as unknown as { id: number }),
    ).rejects.toMatchObject({
      code: 'RUNTIME.PREPARE_MISSING_PARAM',
      meta: { name: 'id', problem: 'undefined-param-value' },
    });
    await expect(prepared.query(runtime, { id: 1 })).resolves.toEqual({ id: 1, name: 'Ada' });
  });
});
