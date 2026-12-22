import { randomBytes } from 'node:crypto';
import { withClient } from '@repo/test-utils';
import { inCi } from '@repo/test-utils/ci';
import { it } from 'vitest';

/** A database of its own on the server `POSTGIS_URL` names. */
export interface PostgisTestDatabase {
  readonly url: string;
  readonly drop: () => Promise<void>;
}

const LOCAL_URL = 'postgres://postgres:postgres@127.0.0.1:5439/postgres';

/** The server the PostGIS tests run against. PGlite has no PostGIS, so these tests need a real server. */
export const postgisServerUrl = process.env['POSTGIS_URL'] || undefined;

/** Registers a test that fails in CI when `POSTGIS_URL` is not set, so the PostGIS tests never skip there, and that skips elsewhere saying how to run them. */
export function requirePostgisServer(): void {
  it('has the PostGIS server its database tests run against', (context) => {
    if (postgisServerUrl !== undefined) return;
    if (inCi)
      throw new Error('POSTGIS_URL is not set, so the PostGIS database tests skipped in CI.');
    context.skip(
      `POSTGIS_URL is not set. To run the PostGIS database tests, run \`docker compose up -d --wait postgis\` or \`docker run -d --rm --platform linux/amd64 -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:5439:5432 postgis/postgis:15-3.5\` and set POSTGIS_URL="${LOCAL_URL}".`,
    );
  });
}

/** Creates an empty database with a unique name on the PostGIS server, without the extension. */
export async function createEmptyDatabase(serverUrl: string): Promise<PostgisTestDatabase> {
  const name = `prisma_postgis_test_${randomBytes(6).toString('hex')}`;
  await withClient(serverUrl, (client) => client.query(`CREATE DATABASE "${name}"`));
  const url = new URL(serverUrl);
  url.pathname = `/${name}`;
  const drop = async () => {
    await withClient(serverUrl, (client) =>
      client.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`),
    );
  };
  return { url: url.toString(), drop };
}

/** Creates a database with a unique name on the PostGIS server and creates the extension in it. */
export async function createPostgisDatabase(serverUrl: string): Promise<PostgisTestDatabase> {
  const database = await createEmptyDatabase(serverUrl);
  try {
    await withClient(database.url, (client) => client.query('CREATE EXTENSION postgis'));
  } catch (error) {
    await database.drop();
    throw error;
  }
  return database;
}
