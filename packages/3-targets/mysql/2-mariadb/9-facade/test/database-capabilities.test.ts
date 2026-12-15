import type { SqlControlFamilyInstance } from '@internal/family-sql/control';
import { createMigrationPlan } from '@internal/family-sql/test';
import type { SqlControlDriverInstance } from '@internal/sql-contract/types';
import { SqlSchemaIR } from '@internal/sql-schema-ir/types';
import controlTarget from '@internal/target-mariadb/control';
import { describe, expect, it } from 'vitest';
import { defineContract } from '../src/exports/contract-builder';

function contractRequiring(requiredCapabilities: readonly string[]) {
  return defineContract({ requiredCapabilities }, () => ({}));
}

function signingFindings(databaseVersionText: string, requiredCapabilities: readonly string[]) {
  return controlTarget.databaseCapabilitiesNotProvided?.({
    contract: contractRequiring(requiredCapabilities),
    schema: new SqlSchemaIR({ tables: {}, databaseVersionText }),
  });
}

describe("signing on MariaDB reads the version against MariaDB's table", () => {
  it('refuses a server older than MariaDB 10.11', () => {
    expect(signingFindings('10.6.18-MariaDB-1:10.6.18+maria~ubu2204', ['db.jsonAgg'])).toEqual({
      database: 'MariaDB',
      findings: [
        { kind: 'older-than-supported', databaseVersion: '10.6.18', oldestSupported: '10.11' },
      ],
    });
  });

  it('names a capability no MariaDB version provides', () => {
    expect(signingFindings('10.11.0', ['db.jsonAgg', 'db.notAThing'])).toEqual({
      database: 'MariaDB',
      findings: [{ kind: 'unrecognized-capabilities', capabilities: ['db.notAThing'] }],
    });
  });

  it('accepts a supported server that provides what the contract requires', () => {
    expect(
      signingFindings('10.11.2', ['db.jsonAgg', 'conn.interactiveTransactions']),
    ).toBeUndefined();
  });
});

describe("the MariaDB migration runner reads the version against MariaDB's table", () => {
  it('refuses a server older than MariaDB 10.11 before it changes anything', async () => {
    const sent: string[] = [];
    const driver = {
      familyId: 'sql',
      targetId: 'mariadb',
      async query(sql: string) {
        sent.push(sql.split('(')[0] ?? sql);
        if (sql.startsWith('SELECT GET_LOCK')) return { rows: [{ acquired: '1' }] };
        if (sql.startsWith('SELECT VERSION()'))
          return { rows: [{ version: '10.6.18-MariaDB-1:10.6.18+maria~ubu2204' }] };
        return { rows: [{ result: '1' }] };
      },
      async close() {},
    } as unknown as SqlControlDriverInstance<'mariadb'>;
    const family = {
      async readSignature() {
        return null;
      },
    } as unknown as SqlControlFamilyInstance;
    const plan = createMigrationPlan({
      targetId: 'mariadb',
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
          'This release of Prisma requires MariaDB 10.11 or later. This database runs MariaDB 10.6.18. Upgrade the database to MariaDB 10.11 or later.',
        databaseUnchanged: true,
      },
      sent: ['SELECT GET_LOCK', 'SELECT VERSION', 'SELECT RELEASE_LOCK'],
    });
  });
});
