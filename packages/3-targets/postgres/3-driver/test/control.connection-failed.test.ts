import { afterEach, describe, expect, it, vi } from 'vitest';

const TODAY_FIX =
  'Verify the database URL, ensure the database is reachable, and confirm credentials/permissions';

const LOCAL_DATABASE_FIX = [
  TODAY_FIX,
  'No PostgreSQL running on this machine yet? Any of these gives you a database:',
  '  A local PostgreSQL, for example in Docker: https://www.prisma.io/docs/prisma-orm/local-database',
  '  `npx create-db@latest`: a hosted Prisma Postgres database with no account. It prints a connection string and a claim URL; claim the database with a free Prisma account within 72 hours or it is deleted',
  '  Your own PostgreSQL: set DATABASE_URL in .env to its connection string',
].join('\n');

async function connectionFailure(url: string): Promise<unknown> {
  const refused = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
  vi.doMock('pg', () => ({
    Client: vi.fn(function Client() {
      return {
        connect: vi.fn(async () => {
          throw refused;
        }),
        end: vi.fn(async () => {}),
        on: vi.fn(),
      };
    }),
  }));
  vi.resetModules();
  const { default: descriptor } = await import('../src/exports/control');
  return descriptor.create(url).then(
    () => undefined,
    (error: unknown) => error,
  );
}

describe('DRIVER.CONNECTION_FAILED from the postgres control driver', () => {
  afterEach(() => {
    vi.doUnmock('pg');
  });

  it.each([
    'postgresql://postgres:prisma@localhost:5432/postgres',
    'postgresql://postgres:prisma@LOCALHOST:5432/postgres',
    'postgresql://postgres:prisma@127.0.0.1:5432/postgres',
    'postgresql://postgres:prisma@[::1]:5432/postgres',
  ])('lists ways to get a database when %s cannot be reached', async (url) => {
    expect(await connectionFailure(url)).toMatchObject({
      code: 'DRIVER.CONNECTION_FAILED',
      fix: LOCAL_DATABASE_FIX,
    });
  });

  it.each([
    'postgresql://postgres:prisma@db.example.com:5432/postgres',
    'postgresql://postgres:prisma@10.0.0.5:5432/postgres',
    'not a url',
  ])('keeps the fix it has today for %s', async (url) => {
    expect(await connectionFailure(url)).toMatchObject({
      code: 'DRIVER.CONNECTION_FAILED',
      fix: TODAY_FIX,
    });
  });
});
