/**
 * Conformance for the hstore codec against a real database. `CREATE EXTENSION` runs in each case's setup, so a dev database without hstore fails here rather than downstream.
 */

import postgresRuntimeDriverDescriptor from '@internal/driver-postgres/runtime';
import type {
  ConformanceConnection,
  PostgresCodecConformanceCase,
} from '@internal/postgres-codec-testkit';
import { runPostgresCodecProjection } from '@internal/postgres-codec-testkit';
import { createDevDatabase, timeouts } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hstoreDescriptor } from '../src/core/codecs';
import { hstoreHstore } from '../src/core/data-types';

const INSTALL_HSTORE = ['CREATE EXTENSION IF NOT EXISTS hstore'] as const;

function hstoreCase(
  label: string,
  value: unknown,
  options: { readonly many?: true; readonly nullValue?: true } = {},
): PostgresCodecConformanceCase {
  return {
    codecId: 'pg/hstore@1',
    descriptor: hstoreDescriptor,
    dataType: hstoreHstore,
    label,
    value,
    setupSql: INSTALL_HSTORE,
    ...options,
  };
}

const cases: readonly PostgresCodecConformanceCase[] = [
  hstoreCase('several pairs', { colour: 'red', size: 'XL' }),
  hstoreCase('quotes, backslashes, commas, arrows and spaces', {
    'q"k': 'say "hi"',
    'back\\slash': 'C:\\temp\\',
    'com,ma': 'a, b',
    'ar=>row': '"x"=>"y"',
    ' spa ced ': ' ',
  }),
  hstoreCase('unicode and line breaks', { 'ünï 😀': 'line\nbreak\ttab' }),
  hstoreCase('the empty key and value', { '': '' }),
  hstoreCase('the text NULL beside a null value', { NULL: 'NULL', missing: null }),
  hstoreCase(
    'keys an object treats specially',
    Object.fromEntries([
      ['__proto__', 'p'],
      ['constructor', 'c'],
    ]),
  ),
  hstoreCase('an empty hstore', {}),
  hstoreCase('a null column', null, { nullValue: true }),
  hstoreCase('a column of several hstores', [{ a: '1' }, {}, { 'q"': 'b\\' }], { many: true }),
  hstoreCase('a column of hstores with a null element', [{ a: null }, null], { many: true }),
];

describe('hstore codec JSON-projection conformance', {
  concurrent: false,
  timeout: timeouts.spinUpPpgDev,
}, () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>> | undefined;
  const driver = postgresRuntimeDriverDescriptor.create();
  let connection: ConformanceConnection | undefined;

  beforeAll(async () => {
    database = await createDevDatabase();
    await driver.connect({ kind: 'url', url: database.connectionString });
    connection = {
      async query(sql, params) {
        const rows: Record<string, unknown>[] = [];
        for await (const row of driver.query<Record<string, unknown>>({
          sql,
          params: [...(params ?? [])],
        })) {
          rows.push(row);
        }
        return rows;
      },
    };
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await driver.close();
    connection = undefined;
    await database?.close();
    database = undefined;
  }, timeouts.spinUpPpgDev);

  for (const conformanceCase of cases) {
    it(`${conformanceCase.codecId} (${conformanceCase.label}) reads the same through its projection as through a row`, async () => {
      const outcome = await runPostgresCodecProjection(connection!, conformanceCase);
      expect(outcome.failure).toBeUndefined();
    });
  }
});
