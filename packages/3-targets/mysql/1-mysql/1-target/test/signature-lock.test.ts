import type { SqlControlDriverInstance } from '@internal/sql-contract/types';
import { describe, expect, it } from 'vitest';
import { withSignatureLock } from '../src/core/signature-lock';

/** The lock name earlier releases take, so a release still running during a deploy waits on the same lock. */
const STORED_LOCK_NAME = "CONCAT('prisma_marker_', LEFT(SHA2(DATABASE(), 256), 50))";

describe('the signature lock', () => {
  it('takes and releases the lock under the name earlier releases use', async () => {
    const statements: string[] = [];
    const driver = {
      familyId: 'sql',
      targetId: 'mysql',
      async query(sql: string) {
        statements.push(sql);
        return { rows: [{ acquired: '1', released: '1' }] };
      },
      async close() {},
    } as unknown as SqlControlDriverInstance<'mysql'>;

    await withSignatureLock(driver, async () => undefined);

    expect(statements).toEqual([
      `SELECT GET_LOCK(${STORED_LOCK_NAME}, ?) AS acquired`,
      `SELECT RELEASE_LOCK(${STORED_LOCK_NAME}) AS released`,
    ]);
  });
});
