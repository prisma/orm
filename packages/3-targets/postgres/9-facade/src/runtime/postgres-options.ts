import type { PostgresDriverCreateOptions } from '@internal/driver-postgres/runtime';
import type { SqlExecutionOptions } from '@internal/sql-runtime';
import {
  type PostgresIsolationLevel,
  postgresIsolationLevelSchema,
} from '@internal/target-postgres/runtime';
import { ifDefined } from '@internal/utils/defined';
import { type } from 'arktype';
import { postgresError } from '../errors';
import type { PostgresTargetId } from './postgres-target-id';

type PostgresDriverCursorOptions = NonNullable<PostgresDriverCreateOptions['cursor']>;

/**
 * Default time to wait for the database to accept a connection, for a client's pool and for a
 * connection's `pg.Client`.
 */
export const DEFAULT_CONNECT_TIMEOUT_MILLIS = 20_000;

/** Timeouts and size of the pool a client creates from a url. */
export interface PostgresPoolOptions {
  /** How long to wait for a new connection to open, and for a pooled one to come free, in milliseconds. 20 seconds by default. */
  readonly connectionTimeoutMillis?: number;
  /** How long a pooled connection may stay idle before the pool closes it, in milliseconds. 30 seconds by default; 0 keeps idle connections open. */
  readonly idleTimeoutMillis?: number;
  /** The most connections the pool opens, a positive integer. 10 by default. */
  readonly max?: number;
}

/**
 * Server-side cursor for reads. Unset reads the whole result before the first row; set streams
 * rows in batches of `batchSize`, 100 when omitted or `undefined`.
 */
export interface PostgresCursorOptions {
  /** How many rows to ask the database for at once: a positive integer, or `'auto'`, which suits most loops over many rows. `'auto'` starts with 100 rows, and then asks for as many as the loop has received so far, up to 1,000 rows or about 4 MB. It estimates the 4 MB from the batch before, so when much wider rows follow narrow ones, one batch can be far larger. Set a number if 1,000 of your widest rows don't fit in memory, or if your loop works so long on each row that 1,000 of them take more than a minute. When the database fails on a row, the loop gets the error in place of the whole batch. When a loop stops early, the database may have read, and with `FOR UPDATE` locked, more rows than the loop received: up to 100 rows or twice as many as the loop received, whichever is more. */
  readonly batchSize?: number | 'auto' | undefined;
}

/**
 * The options `postgres()` and `postgresServerless()` share: how queries run, not where the
 * database is.
 */
export interface PostgresExecutionOptions extends SqlExecutionOptions<PostgresTargetId> {
  readonly cursor?: PostgresCursorOptions;
  readonly transactionOptions?: PostgresTransactionOptions | undefined;
}

export interface PostgresTransactionOptions {
  readonly isolationLevel?: PostgresIsolationLevel | undefined;
  readonly timeout?: number | null | undefined;
}

const transactionOptionsSchema = type({
  'isolationLevel?': postgresIsolationLevelSchema.or('undefined'),
  'timeout?': '1 <= number.integer <= 2147483647 | null | undefined',
}).onUndeclaredKey('reject');

export function validateTransactionOptions(
  options: PostgresTransactionOptions | undefined,
): PostgresTransactionOptions | undefined {
  if (options === undefined) return undefined;
  const result = transactionOptionsSchema(options);
  if (result instanceof type.errors) {
    throw postgresError('RUNTIME.ARGUMENT_INVALID', 'Invalid transaction options', {
      why: result.summary,
      fix: 'Pass an isolationLevel of ReadUncommitted, ReadCommitted, RepeatableRead, or Serializable, or leave it unset. Timeout must be an integer from 1 to 2147483647 milliseconds; null disables it.',
      meta: { extension: 'postgres', argument: 'transactionOptions', received: options },
    });
  }
  return result;
}

const cursorOptionsSchema = type({
  'batchSize?': "number.integer > 0 | 'auto' | undefined",
}).onUndeclaredKey('reject');

export function validateCursorOptions(
  cursor: PostgresCursorOptions | undefined,
  helper: string,
): PostgresCursorOptions | undefined {
  if (cursor === undefined) {
    return undefined;
  }
  const result = cursorOptionsSchema(cursor);
  if (result instanceof type.errors) {
    throw postgresError('RUNTIME.ARGUMENT_INVALID', 'Invalid cursor option', {
      why: result.summary,
      fix: "Pass cursor: { batchSize: 'auto' }, cursor: { batchSize: <positive integer> } or cursor: {} to read through a server-side cursor, or leave cursor unset to read without one.",
      meta: { extension: 'postgres', helper, argument: 'cursor', received: cursor },
    });
  }
  return result;
}

export function toDriverCursorOptions(
  cursor: PostgresCursorOptions | undefined,
): PostgresDriverCursorOptions {
  return cursor === undefined ? { disabled: true } : ifDefined('batchSize', cursor.batchSize);
}
