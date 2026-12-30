import type { SqlControlFamilyInstance } from '@internal/family-sql/control';
import { createMigrationPlan } from '@internal/family-sql/test';
import type { SqlControlDriverInstance } from '@internal/sql-contract/types';
import { SqlSchemaIR } from '@internal/sql-schema-ir/types';
import controlTarget from '@internal/target-mysql/control';
import { describe, expect, it } from 'vitest';
import { defineContract } from '../../src/exports/contract-builder';

function contractRequiring(requiredCapabilities: readonly string[]) {
  return defineContract({ requiredCapabilities }, () => ({}));
}

function signingFindings(databaseVersionText: string, requiredCapabilities: readonly string[]) {
  return controlTarget.databaseCapabilitiesNotProvided?.({
    contract: contractRequiring(requiredCapabilities),
    schema: new SqlSchemaIR({ tables: {}, databaseVersionText }),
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

async function runAgainst(serverVersion: string) {
  const sent: string[] = [];
  const driver = {
    familyId: 'sql',
    targetId: 'mysql',
    async query(sql: string) {
      sent.push(sql.split('(')[0] ?? sql);
      if (sql.startsWith('SELECT GET_LOCK')) return { rows: [{ acquired: '1' }] };
      if (sql.startsWith('SELECT VERSION()')) return { rows: [{ version: serverVersion }] };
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

  return {
    failure: result.ok
      ? undefined
      : {
          code: result.failure.code,
          message: result.failure.message,
          databaseUnchanged: result.failure.meta?.['databaseUnchanged'],
        },
    sent,
  };
}

describe("the MySQL migration runner reads the version against MySQL's table", () => {
  it('refuses a server older than MySQL 8.4 before it changes anything', async () => {
    expect(await runAgainst('8.0.36-log')).toEqual({
      failure: {
        code: 'MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED',
        message:
          'This release of Prisma requires MySQL 8.4 or later. This database runs MySQL 8.0.36. Upgrade the database to MySQL 8.4 or later.',
        databaseUnchanged: true,
      },
      sent: ['SELECT GET_LOCK', 'SELECT VERSION', 'SELECT RELEASE_LOCK'],
    });
  });

  it('refuses a version it cannot read, naming the statement', async () => {
    const { failure } = await runAgainst('not-a-version');
    expect({
      code: failure?.code,
      namesStatement: failure?.message.includes('SELECT VERSION()'),
    }).toEqual({
      code: 'MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED',
      namesStatement: true,
    });
  });
});
