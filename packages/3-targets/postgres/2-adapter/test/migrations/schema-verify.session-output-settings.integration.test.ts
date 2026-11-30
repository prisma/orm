import { type Contract, coreHash, profileHash } from '@internal/contract/types';
import { UNBOUND_NAMESPACE_ID } from '@internal/framework-components/ir';
import { SqlStorage } from '@internal/sql-contract/types';
import {
  PostgresDatabaseSchemaNode,
  postgresCreateNamespace,
} from '@internal/target-postgres/types';
import { applicationDomainOf } from '@repo/test-utils';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createDriver,
  createTestDatabase,
  familyInstance,
  frameworkComponents,
  type PostgresControlDriver,
  resetDatabase,
  testTimeout,
} from './fixtures/runner-fixtures';

const timestamptz = {
  dataType: 'pg/timestamptz',
  codecId: 'pg/timestamptz-temporal@1',
  nullable: false,
  typeParams: { precision: 6 },
} as const;

function stampsContract(): Contract<SqlStorage> {
  return {
    target: 'postgres',
    targetFamily: 'sql',
    profileHash: profileHash('session-output-settings'),
    storage: new SqlStorage({
      storageHash: coreHash('session-output-settings'),
      namespaces: {
        [UNBOUND_NAMESPACE_ID]: postgresCreateNamespace({
          id: UNBOUND_NAMESPACE_ID,
          entries: {
            table: {
              Stamps: {
                columns: {
                  id: { dataType: 'pg/int4', codecId: 'pg/int4@1', nullable: false },
                  firstDay: {
                    ...timestamptz,
                    default: { kind: 'function', expression: "'0001-01-01 00:00:00+00'" },
                  },
                  recent: {
                    ...timestamptz,
                    default: { kind: 'literal', value: '2024-06-01T12:00:00Z' },
                  },
                  beforeYearOne: {
                    ...timestamptz,
                    default: { kind: 'function', expression: "'0001-12-31 23:30:00+00 BC'" },
                  },
                  span: {
                    dataType: 'pg/interval',
                    codecId: 'pg/interval@1',
                    nullable: false,
                    default: { kind: 'function', expression: "'1 day 02:00:00'::interval" },
                  },
                  blob: {
                    dataType: 'pg/bytea',
                    codecId: 'pg/bytea@1',
                    nullable: false,
                    default: { kind: 'literal', value: 'aGVsbG8=' },
                  },
                },
                primaryKey: { columns: ['id'] },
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

interface OutputSettings {
  readonly timeZone: string;
  readonly dateStyle: string;
  readonly intervalStyle: string;
  readonly byteaOutput: string;
  readonly lcMonetary: string;
}

async function outputSettings(driver: PostgresControlDriver): Promise<OutputSettings | undefined> {
  const { rows } = await driver.query<OutputSettings>(
    `SELECT current_setting('TimeZone') AS "timeZone",
            current_setting('DateStyle') AS "dateStyle",
            current_setting('IntervalStyle') AS "intervalStyle",
            current_setting('bytea_output') AS "byteaOutput",
            current_setting('lc_monetary') AS "lcMonetary"`,
  );
  return rows[0];
}

const callerSettings: OutputSettings = {
  timeZone: 'America/New_York',
  dateStyle: 'SQL, DMY',
  intervalStyle: 'sql_standard',
  byteaOutput: 'escape',
  lcMonetary: 'POSIX',
};

const localSettings: OutputSettings = {
  timeZone: 'Asia/Kathmandu',
  dateStyle: 'German, DMY',
  intervalStyle: 'iso_8601',
  byteaOutput: 'escape',
  lcMonetary: '',
};

async function setLocalSettings(driver: PostgresControlDriver): Promise<void> {
  await driver.query(`SET LOCAL TIME ZONE '${localSettings.timeZone}'`);
  await driver.query(`SET LOCAL DateStyle = '${localSettings.dateStyle}'`);
  await driver.query(`SET LOCAL IntervalStyle = '${localSettings.intervalStyle}'`);
  await driver.query(`SET LOCAL bytea_output = '${localSettings.byteaOutput}'`);
  await driver.query(`SET LOCAL lc_monetary = '${localSettings.lcMonetary}'`);
}

async function transactionStart(driver: PostgresControlDriver): Promise<string | undefined> {
  const { rows } = await driver.query<{ transactionStart: string }>(
    'SELECT extract(epoch FROM now())::text AS "transactionStart"',
  );
  return rows[0]?.transactionStart;
}

/** A driver that reads the output settings and the transaction start time before each introspection query. */
function observing(
  inner: PostgresControlDriver,
  observed: { settings: OutputSettings | undefined; transactionStart: string }[],
): PostgresControlDriver {
  return {
    familyId: inner.familyId,
    targetId: inner.targetId,
    query: async (sql: string, params?: readonly unknown[]) => {
      if (sql.includes('information_schema') || sql.includes('pg_catalog')) {
        const { rows } = await inner.query<{ transactionStart: string }>(
          'SELECT extract(epoch FROM now())::text AS "transactionStart"',
        );
        observed.push({
          settings: await outputSettings(inner),
          transactionStart: rows[0]?.transactionStart ?? '',
        });
      }
      return inner.query(sql, params);
    },
    close: async () => {},
  } as unknown as PostgresControlDriver;
}

const driverFailure = 'the driver failed while introspection read check constraints';

/** A driver that fails the check constraint query, after introspection has pinned the settings. */
function failingOnCheckConstraints(
  inner: PostgresControlDriver,
  failure: 'driver' | 'database',
): PostgresControlDriver {
  return {
    familyId: inner.familyId,
    targetId: inner.targetId,
    query: async (sql: string, params?: readonly unknown[]) => {
      if (!sql.includes('pg_get_expr(c.conbin')) return inner.query(sql, params);
      if (failure === 'driver') throw new Error(driverFailure);
      return inner.query('SELECT 1/0');
    },
    close: async () => {},
  } as unknown as PostgresControlDriver;
}

describe('introspection in a session with its own output settings', { concurrent: false }, () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let driver: PostgresControlDriver | undefined;

  beforeAll(async () => {
    database = await createTestDatabase();
  }, testTimeout);

  afterAll(async () => {
    if (database) await database.close();
  }, testTimeout);

  beforeEach(async () => {
    driver = await createDriver(database.connectionString);
    await resetDatabase(driver);
    await driver.query(
      `CREATE TABLE "Stamps" (
        "id" INTEGER NOT NULL,
        "firstDay" TIMESTAMPTZ(6) NOT NULL DEFAULT '0001-01-01 00:00:00+00',
        "recent" TIMESTAMPTZ(6) NOT NULL DEFAULT '2024-06-01 12:00:00+00',
        "beforeYearOne" TIMESTAMPTZ(6) NOT NULL DEFAULT '0001-12-31 23:30:00+00 BC',
        "span" INTERVAL NOT NULL DEFAULT '1 day 02:00:00',
        "blob" BYTEA NOT NULL DEFAULT '\\x68656c6c6f',
        CONSTRAINT "Stamps_pkey" PRIMARY KEY ("id")
      )`,
    );
    await driver.query("SET TIME ZONE 'America/New_York'");
    await driver.query("SET DateStyle = 'SQL, DMY'");
    await driver.query("SET IntervalStyle = 'sql_standard'");
    await driver.query("SET bytea_output = 'escape'");
    await driver.query("SET lc_monetary = 'POSIX'");
  }, testTimeout);

  afterEach(async () => {
    if (driver) {
      await driver.close();
      driver = undefined;
    }
  }, testTimeout);

  it('reads defaults in UTC, ISO, postgres and hex styles, and a contract holding that text verifies', {
    timeout: testTimeout,
  }, async () => {
    const contract = stampsContract();

    const schema = await familyInstance.introspect({ driver: driver!, contract });

    PostgresDatabaseSchemaNode.assert(schema);
    const columns = schema.namespaces['public']?.tables['Stamps']?.columns;
    expect({
      firstDay: columns?.['firstDay']?.default,
      recent: columns?.['recent']?.default,
      beforeYearOne: columns?.['beforeYearOne']?.default,
      span: columns?.['span']?.default,
      blob: columns?.['blob']?.default,
    }).toEqual({
      firstDay: "'0001-01-01 00:00:00+00'::timestamp with time zone",
      recent: "'2024-06-01 12:00:00+00'::timestamp with time zone",
      beforeYearOne: "'0001-12-31 23:30:00+00 BC'::timestamp with time zone",
      span: "'1 day 02:00:00'::interval",
      blob: "'\\x68656c6c6f'::bytea",
    });
    const result = familyInstance.verifySchema({
      contract,
      schema,
      strict: true,
      frameworkComponents,
    });
    expect(result.schema.issues.map((issue) => issue.path.join('/'))).toEqual([]);
  });

  it('reads every query in one transaction, with the output settings and lc_monetary pinned, when the caller has none', {
    timeout: testTimeout,
  }, async () => {
    const observed: { settings: OutputSettings | undefined; transactionStart: string }[] = [];

    await familyInstance.introspect({
      driver: observing(driver!, observed),
      contract: stampsContract(),
    });

    expect(observed.length).toBeGreaterThan(1);
    expect(new Set(observed.map(({ transactionStart }) => transactionStart)).size).toBe(1);
    expect(new Set(observed.map(({ settings }) => JSON.stringify(settings)))).toEqual(
      new Set([
        JSON.stringify({
          timeZone: 'UTC',
          dateStyle: 'ISO, MDY',
          intervalStyle: 'postgres',
          byteaOutput: 'hex',
          lcMonetary: 'C',
        }),
      ]),
    );
    await expect(driver!.query('SAVEPOINT after_introspection')).rejects.toThrow(
      'can only be used in transaction blocks',
    );
  });

  it('reads in the caller transaction, with lc_monetary pinned, and leaves that transaction open', {
    timeout: testTimeout,
  }, async () => {
    const observed: { settings: OutputSettings | undefined; transactionStart: string }[] = [];
    await driver!.query('BEGIN');
    await setLocalSettings(driver!);
    const before = await transactionStart(driver!);

    await familyInstance.introspect({
      driver: observing(driver!, observed),
      contract: stampsContract(),
    });

    const after = await transactionStart(driver!);
    await driver!.query('ROLLBACK');
    expect({
      lcMonetary: [...new Set(observed.map(({ settings }) => settings?.lcMonetary))],
      transactionStarts: [...new Set(observed.map(({ transactionStart }) => transactionStart))],
      after,
    }).toEqual({ lcMonetary: ['C'], transactionStarts: [before], after: before });
  });

  it('leaves the settings the caller set on the session', {
    timeout: testTimeout,
  }, async () => {
    await familyInstance.introspect({ driver: driver!, contract: stampsContract() });

    expect(await outputSettings(driver!)).toEqual(callerSettings);
  });

  it('leaves the settings the caller set inside its transaction', {
    timeout: testTimeout,
  }, async () => {
    await driver!.query('BEGIN');
    await setLocalSettings(driver!);

    await familyInstance.introspect({ driver: driver!, contract: stampsContract() });

    const inTransaction = await outputSettings(driver!);
    await driver!.query('ROLLBACK');
    expect(inTransaction).toEqual(localSettings);
  });

  it('leaves the session settings in place after the caller commits a transaction that set local ones', {
    timeout: testTimeout,
  }, async () => {
    await driver!.query('BEGIN');
    await setLocalSettings(driver!);

    await familyInstance.introspect({ driver: driver!, contract: stampsContract() });
    await driver!.query('COMMIT');

    expect(await outputSettings(driver!)).toEqual(callerSettings);
  });

  it.each([
    { failure: 'driver', message: driverFailure },
    { failure: 'database', message: 'division by zero' },
  ] as const)(
    'passes on a $failure error that stops introspection and restores the caller settings',
    {
      timeout: testTimeout,
    },
    async ({ failure, message }) => {
      const introspection = familyInstance.introspect({
        driver: failingOnCheckConstraints(driver!, failure),
        contract: stampsContract(),
      });

      await expect(introspection).rejects.toThrow(message);
      expect(await outputSettings(driver!)).toEqual(callerSettings);
    },
  );

  it('passes on a driver error that stops introspection inside a transaction and restores the local settings', {
    timeout: testTimeout,
  }, async () => {
    await driver!.query('BEGIN');
    await setLocalSettings(driver!);

    const introspection = familyInstance.introspect({
      driver: failingOnCheckConstraints(driver!, 'driver'),
      contract: stampsContract(),
    });

    await expect(introspection).rejects.toThrow(driverFailure);
    const inTransaction = await outputSettings(driver!);
    await driver!.query('ROLLBACK');
    expect(inTransaction).toEqual(localSettings);
    expect(await outputSettings(driver!)).toEqual(callerSettings);
  });

  it('passes on a database error that stops introspection inside a transaction, and the rollback restores the settings', {
    timeout: testTimeout,
  }, async () => {
    await driver!.query('BEGIN');
    await setLocalSettings(driver!);

    const introspection = familyInstance.introspect({
      driver: failingOnCheckConstraints(driver!, 'database'),
      contract: stampsContract(),
    });

    await expect(introspection).rejects.toThrow('division by zero');
    await driver!.query('ROLLBACK');
    expect(await outputSettings(driver!)).toEqual(callerSettings);
  });
});
