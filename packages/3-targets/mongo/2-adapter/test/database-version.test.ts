import { type Db, MongoNetworkError, MongoServerError } from 'mongodb';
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
    ['answers without a version', async () => ({ ok: 1 })],
    ['answers with a version that is not text', async () => ({ version: 7 })],
    [
      'refuses the command',
      async () => {
        throw new MongoServerError({ message: 'not authorized', code: 13 });
      },
    ],
  ])('returns nothing when the server %s', async (_name, command) => {
    expect(await readDatabaseVersionText(dbAnswering(command))).toBeUndefined();
  });

  it('throws when the connection fails', async () => {
    const dropped = new MongoNetworkError('connection closed');
    const db = dbAnswering(async () => {
      throw dropped;
    });

    await expect(readDatabaseVersionText(db)).rejects.toBe(dropped);
  });
});
