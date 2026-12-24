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

  it.each([
    ['the connection fails', new MongoNetworkError('connection closed')],
    ['the server shuts down', new MongoServerError({ message: 'shutting down', code: 11600 })],
    [
      'the server changes its primary',
      new MongoServerError({ message: 'primary stepped down', code: 189 }),
    ],
    [
      'the server is overloaded',
      new MongoServerError({ message: 'overloaded', code: 462, errorLabels: ['RetryableError'] }),
    ],
  ])('throws the error when %s', async (_name, error) => {
    const db = dbAnswering(async () => {
      throw error;
    });

    await expect(readDatabaseVersionText(db)).rejects.toBe(error);
  });
});
