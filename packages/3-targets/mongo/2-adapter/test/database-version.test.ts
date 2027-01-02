import { type Db, MongoServerError } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { readDatabaseVersionText } from '../src/core/database-version';

function dbAnswering(command: () => Promise<unknown>): Db {
  return { command } as unknown as Db;
}

describe('readDatabaseVersionText', () => {
  it('returns the version as the server writes it', async () => {
    const db = dbAnswering(async () => ({ version: '7.0.14-8', ok: 1 }));

    expect(await readDatabaseVersionText(db)).toBe('7.0.14-8');
  });

  it.each([
    ['without a version', { ok: 1 }],
    ['with a version that is not text', { version: 7 }],
  ])('returns nothing when the server answers %s', async (_name, reply) => {
    expect(await readDatabaseVersionText(dbAnswering(async () => reply))).toBeUndefined();
  });

  it('throws the error of the server as it is', async () => {
    const error = new MongoServerError({ message: 'not authorized', code: 13 });
    const db = dbAnswering(async () => {
      throw error;
    });

    await expect(readDatabaseVersionText(db)).rejects.toBe(error);
  });
});
