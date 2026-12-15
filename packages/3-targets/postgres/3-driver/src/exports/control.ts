import { errorRuntime } from '@internal/errors/execution';
import type {
  ControlDriverConnectOptions,
  ControlDriverDescriptor,
} from '@internal/framework-components/control';
import type { SqlControlDriverInstance } from '@internal/sql-contract/types';
import { SqlQueryError } from '@internal/sql-errors';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { redactDatabaseUrl } from '@internal/utils/redact-db-url';
import { suppressIdleConnectionErrors } from '@internal/utils/suppress-idle-connection-errors';
import type { Client } from 'pg';
import { postgresDriverDescriptorMeta } from '../core/descriptor-meta';
import { normalizePgClientError, normalizePgConnectFailure } from '../normalize-error';
import { watchClientLoss } from '../pg-client-state';
import { controlTextTypes } from '../server-text-types';
import { createPgClient } from '../session-settings';

export class PostgresControlDriver implements SqlControlDriverInstance<'postgres'> {
  readonly familyId = 'sql' as const;
  readonly targetId = 'postgres' as const;

  private readonly client: Client;

  constructor(client: Client) {
    this.client = watchClientLoss(client);
  }

  async query<Row = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<{ readonly rows: Row[] }> {
    try {
      const query =
        params === undefined
          ? { text: sql, types: controlTextTypes }
          : { text: sql, values: [...params], types: controlTextTypes };
      const result = await this.client.query(query);
      return {
        rows: blindCast<Row[], 'pg query rows are shaped by the query result type'>(result.rows),
      };
    } catch (error) {
      throw normalizePgClientError(this.client, error);
    }
  }

  async databaseName(): Promise<string | undefined> {
    const result = await this.query<{ name: unknown }>('select current_database() as name');
    const name = result.rows[0]?.name;
    return typeof name === 'string' && name.length > 0 ? name : undefined;
  }

  async close(): Promise<void> {
    // On a dropped connection end() itself can reject; the caller already has
    // the real failure.
    await this.client.end().catch(() => {});
  }
}

export type PostgresControlPassword = string | (() => string | Promise<string>);

export type PostgresControlConnection =
  | string
  | { readonly url: string; readonly password?: PostgresControlPassword };

function refusal(reason: string, message: string, why: string, fix: string): Error {
  return errorRuntime('RUNTIME.BINDING_INVALID', message, {
    why,
    fix,
    meta: { extension: 'postgres', reason },
  });
}

function urlHasPassword(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.password !== '' || (parsed.searchParams.get('password') ?? '') !== '';
  } catch {
    return false;
  }
}

function connectionOf(connection: PostgresControlConnection): {
  readonly url: string;
  readonly password?: PostgresControlPassword;
} {
  if (typeof connection === 'string') return { url: connection };
  if (typeof connection.url !== 'string') {
    throw refusal(
      'invalid url input',
      'The connection must be a url, or an object with a url',
      `The connection is an object whose url is ${typeof connection.url === 'undefined' ? 'missing' : `a ${typeof connection.url}`}.`,
      'Set db.connection to a postgres:// url, or to { url, password }.',
    );
  }
  const { url, password } = connection;
  if (password === undefined) return { url };
  if (typeof password !== 'string' && typeof password !== 'function') {
    throw refusal(
      'invalid password input',
      'The password must be a string or a function',
      `The password is a ${typeof password}.`,
      'Pass the password as a string, or as a function that returns it or a promise of it.',
    );
  }
  if (urlHasPassword(url)) {
    throw refusal(
      'password in url and password option',
      'The url has a password, so the password option cannot give another',
      'The connection string and the password option both give a password to log in with.',
      'Remove the password from the connection string, or leave out the password option.',
    );
  }
  return { url, password };
}

/**
 * Postgres driver descriptor for CLI config.
 */
const postgresDriverDescriptor: ControlDriverDescriptor<
  'sql',
  'postgres',
  PostgresControlDriver,
  PostgresControlConnection
> = {
  ...postgresDriverDescriptorMeta,
  async create(
    connection: PostgresControlConnection,
    options?: ControlDriverConnectOptions,
  ): Promise<PostgresControlDriver> {
    const { url, password } = connectionOf(connection);
    const client = watchClientLoss(
      suppressIdleConnectionErrors(
        createPgClient(
          {
            connectionString: url,
            ...ifDefined('password', password),
            ...ifDefined('connectionTimeoutMillis', options?.connectTimeoutMs),
          },
          options?.sessionSettings ?? {},
        ),
      ),
    );
    try {
      await client.connect();
      return new PostgresControlDriver(client);
    } catch (error) {
      const normalized = normalizePgConnectFailure(error);
      const redacted = redactDatabaseUrl(url);
      try {
        await client.end();
      } catch {
        // ignore
      }

      const codeFromSqlState = SqlQueryError.is(normalized) ? normalized.sqlState : undefined;
      const causeCode =
        'cause' in normalized && normalized.cause && typeof normalized.cause === 'object'
          ? blindCast<{ readonly code?: unknown }, 'normalized connection cause is object-shaped'>(
              normalized.cause,
            ).code
          : undefined;
      const sqlState = codeFromSqlState ?? causeCode;

      throw errorRuntime('DRIVER.CONNECTION_FAILED', 'Database connection failed', {
        why: normalized.message,
        fix: 'Verify the database URL, ensure the database is reachable, and confirm credentials/permissions',
        meta: {
          ...ifDefined('sqlState', sqlState),
          ...redacted,
        },
        cause: error,
      });
    }
  },
};

export default postgresDriverDescriptor;
