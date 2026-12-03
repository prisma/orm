import type { Contract } from '@internal/contract/types';
import { createMigrationPlan, type SqlControlFamilyInstance } from '@internal/family-sql/control';
import type { SqlControlDriverInstance, SqlStorage } from '@internal/sql-contract/types';
import { SqlSchemaIR } from '@internal/sql-schema-ir/types';
import { describe, expect, it } from 'vitest';
import controlTarget from '../../src/core/migrations/control-target';

function contractRequiring(requiredCapabilities: readonly string[]): Contract<SqlStorage> {
  return { requiredCapabilities } as unknown as Contract<SqlStorage>;
}

function signingFindings(databaseVersion: string, requiredCapabilities: readonly string[]) {
  return controlTarget.databaseCapabilitiesNotProvided?.({
    contract: contractRequiring(requiredCapabilities),
    schema: new SqlSchemaIR({ tables: {}, databaseVersion }),
  });
}

describe("signing on MySQL reads the version against MySQL's table", () => {
  it('refuses a server older than MySQL 8.4', () => {
    expect(signingFindings('8.0.36-log', ['db.jsonAgg'])).toEqual({
      database: 'MySQL',
      findings: [
        { kind: 'older-than-supported', databaseVersion: '8.0.36', oldestSupported: '8.4' },
      ],
    });
  });

  it('names a capability no MySQL version provides', () => {
    expect(signingFindings('8.4.0', ['db.jsonAgg', 'db.notAThing'])).toEqual({
      database: 'MySQL',
      findings: [{ kind: 'unrecognized-capabilities', capabilities: ['db.notAThing'] }],
    });
  });

  it('accepts a supported server that provides what the contract requires', () => {
    expect(
      signingFindings('8.4.2', ['db.jsonAgg', 'conn.interactiveTransactions']),
    ).toBeUndefined();
  });
});

describe("the MySQL migration runner reads the version against MySQL's table", () => {
  it('refuses a server older than MySQL 8.4 before it changes anything', async () => {
    const sent: string[] = [];
    const driver = {
      familyId: 'sql',
      targetId: 'mysql',
      async query(sql: string) {
        sent.push(sql.split('(')[0] ?? sql);
        if (sql.startsWith('SELECT GET_LOCK')) return { rows: [{ acquired: '1' }] };
        if (sql.startsWith('SELECT VERSION()')) return { rows: [{ version: '8.0.36-log' }] };
        return { rows: [{ result: '1' }] };
      },
      async close() {},
    } as unknown as SqlControlDriverInstance<'mysql'>;
    const family = {
      async readSignature() {
        return null;
      },
    } as unknown as SqlControlFamilyInstance;
    const plan = createMigrationPlan({
      targetId: 'mysql',
      spaceId: 'app',
      origin: null,
      destination: { storageHash: 'sha256:dest' },
      operations: [],
      providedInvariants: [],
    });

    const result = await controlTarget.migrations.createRunner(family).execute({
      driver,
      perSpaceOptions: [
        {
          space: 'app',
          plan,
          driver,
          destinationContract: contractRequiring(['db.jsonAgg']),
          policy: { allowedOperationClasses: ['additive'] },
          frameworkComponents: [],
          migrationEdges: [],
        },
      ],
    } as never);

    expect({
      failure: result.ok
        ? undefined
        : {
            code: result.failure.code,
            message: result.failure.message,
            databaseUnchanged: result.failure.meta?.['databaseUnchanged'],
          },
      sent,
    }).toEqual({
      failure: {
        code: 'MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED',
        message:
          'This release of Prisma requires MySQL 8.4 or later. This database runs MySQL 8.0.36. Upgrade the database to MySQL 8.4 or later.',
        databaseUnchanged: true,
      },
      sent: ['SELECT GET_LOCK', 'SELECT VERSION', 'SELECT RELEASE_LOCK'],
    });
  });
});
