/**
 * Guard for the release that made a model with no `@@map` name its table
 * verbatim (`model UserProfile` -> table `UserProfile`, previously
 * `userProfile`). A schema upgraded without the codemod would plan a drop of
 * `userProfile` and a create of `UserProfile`, losing the table's rows. The
 * planner refuses that shape and tells the user how to keep the table.
 *
 * Removal condition: delete this guard and this test once the release that
 * introduced the verbatim default is no longer within the supported upgrade
 * window.
 */

import { type Contract, coreHash, profileHash } from '@internal/contract/types';
import type { ExecuteRequestLowerer } from '@internal/family-sql/control-adapter';
import { APP_SPACE_ID } from '@internal/framework-components/control';
import { UNBOUND_NAMESPACE_ID } from '@internal/framework-components/ir';
import { SqlStorage } from '@internal/sql-contract/types';
import { SqlSchemaIR } from '@internal/sql-schema-ir/types';
import { applicationDomainOf } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { createSqliteMigrationPlanner } from '../../src/core/migrations/planner';
import { sqliteCreateNamespace } from '../../src/core/sqlite-unbound-database';
import { introspectedColumn, sqliteTestComponents } from '../sqlite-test-types';

const stubLowerer: ExecuteRequestLowerer = {
  lower: () => {
    throw new Error('lower() called on stubLowerer — planner must use lowerToExecuteRequest()');
  },
  renderColumnDefault: async () => '',
  lowerToExecuteRequest: async () => ({ sql: '', params: [] }),
};

const DESTRUCTIVE_POLICY = {
  allowedOperationClasses: ['additive', 'widening', 'destructive'] as const,
};

interface ContractOptions {
  readonly extraColumn?: string;
}

function contractWithTable(
  tableName: string,
  { extraColumn }: ContractOptions = {},
): Contract<SqlStorage> {
  return {
    target: 'sqlite',
    targetFamily: 'sql',
    profileHash: profileHash('table-name-case-guard-test'),
    storage: new SqlStorage({
      storageHash: coreHash('table-name-case-guard-test'),
      namespaces: {
        [UNBOUND_NAMESPACE_ID]: sqliteCreateNamespace({
          id: UNBOUND_NAMESPACE_ID,
          entries: {
            table: {
              [tableName]: {
                columns: {
                  id: { dataType: 'sqlite/integer', codecId: 'sqlite/integer@1', nullable: false },
                  email: { dataType: 'sqlite/text', codecId: 'sqlite/text@1', nullable: false },
                  ...(extraColumn === undefined
                    ? {}
                    : {
                        [extraColumn]: {
                          dataType: 'sqlite/text',
                          codecId: 'sqlite/text@1',
                          nullable: true,
                        },
                      }),
                },
                primaryKey: { columns: ['id'], name: `${tableName}_pkey` },
                uniques: [],
                indexes: [],
                foreignKeys: [],
              },
            },
          },
        }),
      },
    }),
    roots: {},
    domain: applicationDomainOf({ models: {} }),
    requiredCapabilities: {},
    extensions: {},
    meta: {},
  };
}

function liveSchema(tableNames: readonly string[]): SqlSchemaIR {
  return new SqlSchemaIR({
    tables: Object.fromEntries(
      tableNames.map((tableName) => [
        tableName,
        {
          name: tableName,
          columns: {
            id: introspectedColumn({ name: 'id', typeText: 'integer', nullable: false }),
            email: introspectedColumn({ name: 'email', typeText: 'text', nullable: false }),
          },
          primaryKey: { columns: ['id'], name: `${tableName}_pkey` },
          foreignKeys: [],
          uniques: [],
          indexes: [],
        },
      ]),
    ),
  });
}

function planFromLive(
  previousTables: readonly string[],
  nextTable: string,
  options: ContractOptions = {},
) {
  const planner = createSqliteMigrationPlanner(stubLowerer);
  return () =>
    planner.plan({
      contract: contractWithTable(nextTable, options),
      schema: liveSchema(previousTables),
      policy: DESTRUCTIVE_POLICY,
      fromContract: null,
      origin: null,
      statements: [],
      frameworkComponents: sqliteTestComponents,
      spaceId: APP_SPACE_ID,
      snapshotsImportPath: '../../snapshots',
    });
}

describe('SQLite planner table-name case guard', () => {
  it('refuses to drop userProfile and create UserProfile', () => {
    const result = planFromLive(['userProfile'], 'UserProfile')();

    expect(result.kind).toBe('failure');
    if (result.kind !== 'failure') return;
    expect(result.conflicts).toEqual([
      expect.objectContaining({
        kind: 'tableNameCaseChanged',
        summary: expect.stringContaining('UserProfile'),
        why: expect.stringContaining('@@map("userProfile")'),
        meta: expect.objectContaining({ code: 'MIGRATION.TABLE_NAME_CASE_CHANGED' }),
      }),
    ]);
    expect(result.conflicts[0]?.summary).toContain('MIGRATION.TABLE_NAME_CASE_CHANGED');
    expect(result.conflicts[0]?.why).toContain(
      'in a project with migration history: make the rename its own change of the contract source; then run `prisma contract emit`; then create its migration with `prisma migration new --from <hash of the migration the database is at>`; then add ...this.renameTable({ table: "userProfile", to: "UserProfile" }) to the migration\'s operations, which renames the table and the objects named after it.',
    );
    expect(result.conflicts[0]?.why).not.toContain('--rename');
    expect(result.conflicts[0]?.why).toMatch(
      /^To keep table "userProfile" and its rows, add @@map\("userProfile"\) to model UserProfile in the contract source, or run the add-model-map codemod over the contract source; then run `prisma contract emit`; then plan again\. /,
    );
  });

  it('gives a by-hand rename through a temporary name, because SQLite refuses a case-only rename in one statement', () => {
    const result = planFromLive(['userProfile'], 'UserProfile')();

    expect(result.kind).toBe('failure');
    if (result.kind !== 'failure') return;
    expect(result.conflicts[0]?.why).toContain(
      'In a project that uses db update, rename the table by hand with ALTER TABLE "userProfile" RENAME TO "_prisma_rename_UserProfile" and ALTER TABLE "_prisma_rename_UserProfile" RENAME TO "UserProfile"; then run `prisma db update`.',
    );
  });

  it('still refuses when UserProfile also gained a column', () => {
    const result = planFromLive(['userProfile'], 'UserProfile', { extraColumn: 'nickname' })();

    expect(result.kind).toBe('failure');
    if (result.kind !== 'failure') return;
    expect(result.conflicts.map((conflict) => conflict.kind)).toEqual(['tableNameCaseChanged']);
  });

  it('plans nothing once the model maps back to userProfile', async () => {
    const result = planFromLive(['userProfile'], 'userProfile')();

    expect(result.kind).toBe('success');
    if (result.kind !== 'success') return;
    expect(await Promise.all(result.plan.operations)).toEqual([]);
  });

  it('plans a plain create against an empty database', async () => {
    const result = planFromLive([], 'UserProfile')();

    expect(result.kind).toBe('success');
    if (result.kind !== 'success') return;
    const ids = (await Promise.all(result.plan.operations)).map((op) => op.id);
    expect(ids).toContain('table.UserProfile');
    expect(ids.some((id) => id.startsWith('dropTable.'))).toBe(false);
  });

  it('plans a normal drop and create when the new table name is unrelated', async () => {
    const result = planFromLive(['userProfile'], 'Accounts')();

    expect(result.kind).toBe('success');
    if (result.kind !== 'success') return;
    const ops = await Promise.all(result.plan.operations);
    const ids = ops.map((op) => op.id);
    expect(ids).toContain('dropTable.userProfile');
    expect(ids).toContain('table.Accounts');
  });
});
