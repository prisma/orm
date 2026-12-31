/**
 * Prisma 7 writes an index's `where: raw("...")` into DDL as given, and Postgres stores the
 * predicate in its own form. The Prisma 7 source reads the text as written, so `db verify` reports
 * a text that is not the stored one together with the stored one (ADR 252).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { withClient } from '@repo/test-utils';
import { dirname, join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { runSchemaVerify, timeouts, useDevDatabase } from '../family.schema-verify.helpers';
import { loadPrisma7Schema } from './load-prisma7-schema';

const fixtureDir = join(
  dirname(fileURLToPath(import.meta.url)),
  '../fixtures/prisma7-source/partial-indexes',
);

const advice =
  'The two are compared exactly, and the database may store a predicate in a form of its own, so they can mean the same. If they do, write the predicate in the contract source as the database stores it.';

describe('Prisma 7 partial indexes against the database Prisma 7 built', () => {
  const { getConnectionString } = useDevDatabase();

  const findingsFor = async (schemaFile: string) => {
    const contract = await loadPrisma7Schema(join(fixtureDir, schemaFile));
    const verified = await runSchemaVerify(
      getConnectionString(),
      new PostgresContractSerializer().serializeContract(contract),
      { strict: true },
    );
    return verified.schema.issues.map(({ path, explanation }) => ({ path, explanation }));
  };

  it(
    'reports a raw predicate that is not the stored text with both texts, and nothing once it is',
    async () => {
      await withClient(getConnectionString(), (client) =>
        client.query(readFileSync(join(fixtureDir, 'migration.sql'), 'utf8')),
      );

      expect(await findingsFor('schema.prisma')).toEqual([
        {
          path: ['database', 'public', 'Item', 'index:Item_raw_nullable'],
          explanation: {
            text: `The contract's index has the predicate "archived_at IS NULL", and the database's index has the predicate "(archived_at IS NULL)". ${advice}`,
            cause: 'possibly-equivalent',
          },
        },
        {
          path: ['database', 'public', 'Item', 'index:Item_raw_enum'],
          explanation: {
            text: `The contract's index has the predicate "status = 'ACTIVE'", and the database's index has the predicate "(status = 'ACTIVE'::\\"Status\\")". Each text is shown as a JSON string, so \\" stands for a double quote, \\\\ for a backslash and \\n for a line break. ${advice}`,
            cause: 'possibly-equivalent',
          },
        },
      ]);

      expect(await findingsFor('stored-form.prisma')).toEqual([]);
    },
    timeouts.spinUpPpgDev,
  );
});
