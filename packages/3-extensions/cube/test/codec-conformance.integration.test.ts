/**
 * Conformance for the cube codec against a real database. `CREATE EXTENSION` runs in each case's setup, so a dev database without cube fails here rather than downstream.
 */

import postgresRuntimeDriverDescriptor from '@internal/driver-postgres/runtime';
import type {
  ConformanceConnection,
  PostgresCodecConformanceCase,
} from '@internal/postgres-codec-testkit';
import { runPostgresCodecProjection } from '@internal/postgres-codec-testkit';
import { createDevDatabase, timeouts } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cubeDescriptor } from '../src/core/codecs';
import { cubeCube } from '../src/core/data-types';

function cubeCase(
  label: string,
  value: unknown,
  options: { readonly many?: true; readonly nullValue?: true } = {},
): PostgresCodecConformanceCase {
  return {
    codecId: 'pg/cube@1',
    descriptor: cubeDescriptor,
    dataType: cubeCube,
    label,
    value,
    setupSql: ['CREATE EXTENSION IF NOT EXISTS cube'],
    ...options,
  };
}

const cases: readonly PostgresCodecConformanceCase[] = [
  cubeCase('a point', [1, 2, 3]),
  cubeCase('a box', { from: [3, 4], to: [1, 2] }),
  cubeCase('no dimensions', []),
  cubeCase(
    '100 dimensions, the most PostgreSQL allows',
    Array.from({ length: 100 }, (_, index) => index),
  ),
  cubeCase('float8 extremes', [0.1, -0, 5e-324, 1.7976931348623157e308, 1e-7]),
  cubeCase('special floats', [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]),
  cubeCase('a null column', null, { nullValue: true }),
  cubeCase('a column of cubes', [[1, 2], { from: [1], to: [2] }], { many: true }),
  cubeCase('a column of cubes with a null element', [[1], null], { many: true }),
];

describe('cube codec JSON-projection conformance', {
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
