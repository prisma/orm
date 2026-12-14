import type { ControlStack } from '@internal/framework-components/control';
import type { SqlControlDriverInstance } from '@internal/sql-contract/types';
import type { SqlSchemaIR } from '@internal/sql-schema-ir/types';
import { describe, expect, it } from 'vitest';
import { createMysqlControlAdapter } from '../src/core/migrations/control-adapter';
import type { MysqlCatalogRows } from '../src/core/migrations/introspection';
import { createAdapter, recordingDriver } from './helpers';

const stack = {
  target: { targetId: 'mariadb' },
  extensions: [],
  declaredDataTypes: [],
} as unknown as ControlStack<'sql', 'mariadb'>;

const catalog: MysqlCatalogRows = {
  tables: ['T'],
  columns: [
    {
      table_name: 'T',
      column_name: 'id',
      ordinal_position: '1',
      column_default: null,
      is_nullable: 'NO',
      column_type: 'int',
      extra: '',
    },
  ],
  indexes: [],
  constraints: [],
  foreignKeys: [],
};

describe('the control adapter of a target that extends MySQL', () => {
  it('carries the target id of its stack, introspects through the catalog reader it is given, and records the version the server reports', async () => {
    const readers: SqlControlDriverInstance<string>[] = [];
    const adapter = createMysqlControlAdapter(stack, {
      readCatalog: async (driver) => {
        readers.push(driver);
        return catalog;
      },
    });
    const driver = {
      ...recordingDriver((sql) =>
        sql === 'SELECT VERSION() AS version' ? [{ version: '11.4.2-MariaDB' }] : [],
      ),
      targetId: 'mariadb' as const,
    };
    const schema = (await adapter.introspect(driver)) as SqlSchemaIR;
    expect({
      targetId: adapter.targetId,
      readWith: readers.map(({ targetId }) => targetId),
      tables: Object.keys(schema.tables),
      databaseVersionText: schema.databaseVersionText,
      statements: driver.statements,
    }).toEqual({
      targetId: 'mariadb',
      readWith: ['mariadb'],
      tables: ['T'],
      databaseVersionText: '11.4.2-MariaDB',
      statements: ['SELECT VERSION() AS version'],
    });
  });
});

describe('the signature upsert', () => {
  const insert =
    'INSERT INTO `prisma_signatures` (space, core_hash, profile_hash, invariants, signed_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP(3))';
  const update =
    'core_hash = ?, profile_hash = ?, invariants = ?, signed_at = CURRENT_TIMESTAMP(3)';

  function recordUpsert() {
    const calls: { sql: string; params: readonly unknown[] }[] = [];
    const driver = recordingDriver((sql, params) => {
      calls.push({ sql, params });
      return [];
    });
    return { calls, driver };
  }

  it('binds its values a second time for the update, naming no row alias, so MySQL and MariaDB both run it, and records no policies the destination does not record', async () => {
    const { calls, driver } = recordUpsert();
    await createAdapter().initSignature(driver, 'app', {
      storageHash: 'sha256:a',
      profileHash: 'sha256:p',
      invariants: ['inv'],
    });
    expect(calls).toEqual([
      {
        sql: `${insert} ON DUPLICATE KEY UPDATE ${update}`,
        params: ['app', 'sha256:a', 'sha256:p', '["inv"]', 'sha256:a', 'sha256:p', '["inv"]'],
      },
    ]);
  });

  it('records the policies in prisma_config when the destination records them', async () => {
    const { calls, driver } = recordUpsert();
    await createAdapter().initSignature(driver, 'app', {
      storageHash: 'sha256:a',
      profileHash: 'sha256:p',
      databasePolicies: {
        change: ['migrate'],
        dataProtection: {
          dataLoss: 'data-loss-forbidden',
          accessWidening: 'access-widening-with-consent',
        },
      },
    });
    const policies =
      '{"change":["migrate"],"dataProtection":{"dataLoss":"data-loss-forbidden","accessWidening":"access-widening-with-consent"}}';
    expect(calls).toEqual([
      {
        sql: `${insert} ON DUPLICATE KEY UPDATE ${update}`,
        params: ['app', 'sha256:a', 'sha256:p', '[]', 'sha256:a', 'sha256:p', '[]'],
      },
      {
        sql: 'INSERT INTO `prisma_config` (id, policies) VALUES (?, ?) ON DUPLICATE KEY UPDATE policies = ?',
        params: [1, policies, policies],
      },
    ]);
  });
});
