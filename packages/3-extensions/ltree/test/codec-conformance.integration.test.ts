/**
 * Conformance for the ltree codecs against a real database. `CREATE EXTENSION` runs in each case's setup, so a dev database without ltree fails here rather than downstream.
 */

import postgresRuntimeDriverDescriptor from '@internal/driver-postgres/runtime';
import type {
  ConformanceConnection,
  PostgresCodecConformanceCase,
} from '@internal/postgres-codec-testkit';
import { runPostgresCodecProjection } from '@internal/postgres-codec-testkit';
import { createDevDatabase, timeouts } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lqueryDescriptor, ltreeDescriptor, ltxtqueryDescriptor } from '../src/core/codecs';
import { ltreeLquery, ltreeLtree, ltreeLtxtquery } from '../src/core/data-types';

const INSTALL_LTREE = ['CREATE EXTENSION IF NOT EXISTS ltree'] as const;

const codecs = {
  'pg/ltree@1': { descriptor: ltreeDescriptor, dataType: ltreeLtree },
  'pg/lquery@1': { descriptor: lqueryDescriptor, dataType: ltreeLquery },
  'pg/ltxtquery@1': { descriptor: ltxtqueryDescriptor, dataType: ltreeLtxtquery },
} as const;

function ltreeCase(
  codecId: keyof typeof codecs,
  label: string,
  value: unknown,
  options: { readonly many?: true; readonly nullValue?: true } = {},
): PostgresCodecConformanceCase {
  return { codecId, ...codecs[codecId], label, value, setupSql: INSTALL_LTREE, ...options };
}

const cases: readonly PostgresCodecConformanceCase[] = [
  ltreeCase('pg/ltree@1', 'a path of several labels', 'Top.Science.Astronomy'),
  ltreeCase('pg/ltree@1', 'one label', 'Top'),
  ltreeCase('pg/ltree@1', 'the empty path', ''),
  ltreeCase('pg/ltree@1', 'labels with digits, underscores and hyphens', 'a_1.b-2.C3'),
  ltreeCase('pg/ltree@1', 'a null column', null, { nullValue: true }),
  ltreeCase('pg/ltree@1', 'a column of several paths', ['Top', 'Top.Science'], { many: true }),
  ltreeCase('pg/ltree@1', 'a column of paths with a null element', ['Top', null], { many: true }),
  ltreeCase('pg/lquery@1', 'a pattern', '*.Astronomy.*'),
  ltreeCase('pg/ltxtquery@1', 'a label query', 'Astronomy & !Cosmology'),
];

describe('ltree codec JSON-projection conformance', {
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
