import type { SqlControlAdapter } from '@internal/family-sql/control-adapter';
import {
  DEFAULT_DATABASE_POLICIES,
  storedDatabasePolicies,
} from '@internal/framework-components/control';
import { DdlColumn, DdlNode } from '@internal/sql-relational-core/ast';
import { createTable } from '@internal/target-mysql/contract-free';
import type { MysqlDdlVisitor } from '@internal/target-mysql/ddl';
import { describe, expect, it } from 'vitest';
import { mysqlAdapterCapabilities } from '../src/core/capabilities';
import { createAdapter, recordingDriver } from './helpers';

class OtherDdl extends DdlNode {
  readonly kind = 'other' as const;
}

class CreateTableFromAnotherCopy extends DdlNode {
  readonly kind = 'copied-create-table' as const;
  accept<R>(visitor: MysqlDdlVisitor<R>): R {
    return visitor.createTable(
      createTable({ table: 'Copied', columns: [new DdlColumn({ name: 'id', type: 'int' })] }),
    );
  }
}

const signatureRow = {
  space: 'app',
  core_hash: 'sha256:core',
  profile_hash: 'sha256:profile',
  invariants: '["b","a"]',
  signed_at: '2024-01-02 03:04:05.678',
};

const ledgerRow = {
  space: 'app',
  migration_name: '20240101_init',
  migration_hash: 'sha256:m',
  origin_core_hash: null,
  destination_core_hash: 'sha256:core',
  operations: '[{"id":"one"},{"id":"two"}]',
  created_at: '2024-01-02 03:04:05.678',
};

/** An error as the MySQL driver reports a failed statement: the server's error, with its number, as the cause. */
function serverError(errno: number, message: string): Error {
  return new Error(message, { cause: Object.assign(new Error(message), { errno }) });
}

const ER_NO_SUCH_TABLE = 1146;
const ER_TABLEACCESS_DENIED_ERROR = 1142;

/** The table a statement that only checks the role can open one names. */
function probedTable(sql: string): string | undefined {
  return /^SELECT 1 FROM `(\w+)` LIMIT 0$/.exec(sql)?.[1];
}

function catalogDriver(tables: readonly string[], rows: readonly Record<string, unknown>[]) {
  return recordingDriver((sql, params) => {
    const probed = probedTable(sql);
    if (probed !== undefined) {
      if (tables.includes(probed)) return [];
      throw serverError(ER_NO_SUCH_TABLE, `Table 'db.${probed}' doesn't exist`);
    }
    if (sql.includes('information_schema.TABLES')) {
      return tables.includes(String(params[0])) ? [{ TABLE_NAME: params[0] }] : [];
    }
    if (sql.includes('AS result')) return [{ result: '0' }];
    return rows;
  });
}

/** The answer to the check that `prisma_signatures` has each column, with its data type, that every release reads the `_prisma` row through, for a table with `columns`. */
function signatureColumnsAnswer(
  columns: Readonly<Record<string, string>>,
  params: readonly unknown[],
): readonly Record<string, unknown>[] {
  const pairs = params.slice(1);
  let matched = 0;
  for (let i = 0; i < pairs.length; i += 2) {
    if (columns[String(pairs[i])] === pairs[i + 1]) matched += 1;
  }
  return [{ result: matched * 2 === pairs.length ? '1' : '0' }];
}

const PRISMAS_SIGNATURE_COLUMNS = {
  space: 'varchar',
  core_hash: 'varchar',
  profile_hash: 'varchar',
  invariants: 'text',
};

describe('MysqlControlAdapter', () => {
  it('reports the capabilities of MySQL 8.4', () => {
    expect(mysqlAdapterCapabilities).toEqual([
      'conn.interactiveTransactions',
      'db.defaultInInsert',
      'db.enums',
      'db.foreignKeys',
      'db.jsonAgg',
      'db.jsonAggWithoutTruncation',
      'db.limit',
      'db.orderBy',
      'db.outerReferencesInDerivedTables',
    ]);
  });

  it('names its signature table', () => {
    expect(createAdapter().signatureLocation).toBe('prisma_signatures');
  });

  it('reads no signature from a database without the signature table', async () => {
    const adapter = createAdapter();
    const driver = catalogDriver([], []);
    expect(await adapter.readSignature(driver, 'app')).toBeNull();
    expect(await adapter.readAllSignatures(driver)).toEqual(new Map());
    expect(await adapter.readLedger(driver)).toEqual([]);
  });

  it('reads a signature row as MySQL sends it', async () => {
    const adapter = createAdapter();
    const driver = catalogDriver(['prisma_signatures'], [signatureRow]);
    const expected = {
      storageHash: 'sha256:core',
      profileHash: 'sha256:profile',
      contractJson: null,
      canonicalVersion: null,
      updatedAt: new Date('2024-01-02T03:04:05.678Z'),
      appTag: null,
      meta: {},
      invariants: ['b', 'a'],
    };
    expect(await adapter.readSignature(driver, 'app')).toEqual(expected);
    expect(driver.statements.at(-1)).toBe(
      'SELECT `space`, `core_hash`, `profile_hash`, `invariants`, `signed_at` FROM `prisma_signatures` WHERE `space` = ?',
    );
  });

  it('reads every space through the columns every release of Prisma 8 reads, so a later major that changes signed_at does not break it', async () => {
    const adapter = createAdapter();
    const { signed_at: _signedAt, ...row } = signatureRow;
    const driver = catalogDriver(['prisma_signatures'], [row]);
    expect(await adapter.readAllSignatures(driver)).toEqual(
      new Map([
        [
          'app',
          expect.objectContaining({
            storageHash: 'sha256:core',
            profileHash: 'sha256:profile',
            invariants: ['b', 'a'],
          }),
        ],
      ]),
    );
    expect(driver.statements.at(-1)).toBe(
      'SELECT `space`, `core_hash`, `profile_hash`, `invariants` FROM `prisma_signatures`',
    );
  });

  it("reads the _prisma space's own row through the columns every release of Prisma 8 reads it through", async () => {
    const driver = recordingDriver((sql, params) => {
      if (sql.includes('information_schema.TABLES')) return [{ TABLE_NAME: 'prisma_signatures' }];
      if (sql.includes('information_schema.COLUMNS')) {
        return signatureColumnsAnswer(PRISMAS_SIGNATURE_COLUMNS, params);
      }
      return [{ space: '_prisma', core_hash: 'h', profile_hash: 'p', invariants: '[]' }];
    });
    expect(await createAdapter().readSignature(driver, '_prisma')).toMatchObject({
      storageHash: 'h',
      invariants: [],
    });
    expect(driver.statements.at(-1)).toBe(
      'SELECT `space`, `core_hash`, `profile_hash`, `invariants` FROM `prisma_signatures` WHERE `space` = ?',
    );
  });

  it.each([
    ['lacks a column every release reads it through', { space: 'varchar' }],
    [
      'has such a column with another data type, as the first migration also checks',
      { ...PRISMAS_SIGNATURE_COLUMNS, invariants: 'json' },
    ],
  ])(
    "reads no _prisma row from a prisma_signatures that %s, so the space's first migration runs and names the table",
    async (_name, columns) => {
      const driver = recordingDriver((sql, params) => {
        if (sql.includes('information_schema.TABLES')) return [{ TABLE_NAME: 'prisma_signatures' }];
        if (sql.includes('information_schema.COLUMNS'))
          return signatureColumnsAnswer(columns, params);
        return [{ space: '_prisma' }];
      });
      expect(await createAdapter().readSignature(driver, '_prisma')).toBeNull();
    },
  );

  it('says the tables are behind when a release candidate of Prisma 8 left them, for every read but that of the _prisma space', async () => {
    const adapter = createAdapter();
    const driver = catalogDriver(['_prisma_marker', '_prisma_ledger'], []);
    const behind = { code: 'CONTRACT.PRISMA_SPACE_BEHIND' };
    await expect(adapter.readSignature(driver, 'app')).rejects.toMatchObject(behind);
    await expect(adapter.readAllSignatures(driver)).rejects.toMatchObject(behind);
    await expect(adapter.readLedger(driver, 'app')).rejects.toMatchObject(behind);
    await expect(adapter.readDatabaseConfig(driver)).rejects.toMatchObject(behind);
    expect({
      signature: await adapter.readSignature(driver, '_prisma'),
      ledger: await adapter.readLedger(driver, '_prisma'),
    }).toEqual({ signature: null, ledger: [] });
  });

  it.each([['_prisma_marker'], ['_prisma_ledger']])(
    "says the tables are behind while the release candidates' %s is left beside Prisma's tables, so a stopped move is never read as finished",
    async (left) => {
      const adapter = createAdapter();
      const driver = catalogDriver(
        ['prisma_signatures', 'prisma_config', 'prisma_ledger', left],
        [{ ...signatureRow, policies: '{}' }],
      );
      const behind = { code: 'CONTRACT.PRISMA_SPACE_BEHIND' };
      await expect(adapter.readSignature(driver, 'app')).rejects.toMatchObject(behind);
      await expect(adapter.readAllSignatures(driver)).rejects.toMatchObject(behind);
      await expect(adapter.readLedger(driver, 'app')).rejects.toMatchObject(behind);
      await expect(adapter.readDatabaseConfig(driver)).rejects.toMatchObject(behind);
    },
  );

  it('explains a behind database by the release candidate tables it found, reading them once', async () => {
    let markerAsked = 0;
    const driver = recordingDriver((sql, params) => {
      if (sql.includes('information_schema.TABLES') && params[0] === '_prisma_marker') {
        markerAsked += 1;
        return markerAsked === 1 ? [{ TABLE_NAME: '_prisma_marker' }] : [];
      }
      return [];
    });
    const error = await createAdapter()
      .readSignature(driver, 'app')
      .catch((thrown: unknown) => thrown);
    expect({ error, markerAsked }).toEqual({
      error: expect.objectContaining({
        code: 'CONTRACT.PRISMA_SPACE_BEHIND',
        why: expect.stringMatching(/^They are in the table `_prisma_marker`,/),
      }),
      markerAsked: 1,
    });
  });

  it.each([
    [
      'has the columns every release reads the _prisma row through',
      '1',
      'the move stopped part way',
    ],
    ['is a project table without them', '0', 'They are in the table `_prisma_marker`,'],
  ])(
    "says whether a move stopped part way by whether prisma_signatures beside the release candidates' _prisma_marker %s",
    async (_name, hasColumns, why) => {
      const driver = recordingDriver((sql, params) => {
        if (sql.includes('information_schema.TABLES')) {
          return ['_prisma_marker', 'prisma_signatures'].includes(String(params[0]))
            ? [{ TABLE_NAME: params[0] }]
            : [];
        }
        if (sql.includes('information_schema.COLUMNS')) return [{ result: hasColumns }];
        if (sql.includes('FROM `prisma_signatures`')) return [{ result: '0' }];
        return [];
      });
      await expect(createAdapter().readSignature(driver, 'app')).rejects.toMatchObject({
        code: 'CONTRACT.PRISMA_SPACE_BEHIND',
        why: expect.stringContaining(why),
      });
    },
  );

  it('names prisma_config as where the policies are recorded', () => {
    expect(createAdapter().databaseConfigLocation).toBe('the table prisma_config');
  });

  it('reads the policies from prisma_config, whatever prisma_signatures holds', async () => {
    const driver = catalogDriver(['prisma_config'], [{ policies: '{"change":["migrate"]}' }]);
    expect(await createAdapter().readDatabaseConfig(driver)).toEqual({
      policies: { change: ['migrate'] },
    });
    expect(driver.statements.at(-1)).toBe('SELECT policies FROM `prisma_config` WHERE id = ?');
  });

  it('reads policies that are not JSON as the text they are, which the framework reports as unreadable', async () => {
    const driver = catalogDriver(['prisma_config'], [{ policies: 'not json' }]);
    expect(await createAdapter().readDatabaseConfig(driver)).toEqual({ policies: 'not json' });
  });

  it('records no policies when prisma_config is missing or has no row', async () => {
    expect({
      missing: await createAdapter().readDatabaseConfig(catalogDriver([], [])),
      empty: await createAdapter().readDatabaseConfig(catalogDriver(['prisma_config'], [])),
    }).toEqual({ missing: { policies: undefined }, empty: { policies: undefined } });
  });

  it('fails closed, naming prisma_config, when the policies cannot be read', async () => {
    const driver = recordingDriver((sql, params) => {
      if (sql.includes('information_schema.TABLES')) {
        return params[0] === 'prisma_config' ? [{ TABLE_NAME: 'prisma_config' }] : [];
      }
      throw new Error("SELECT command denied to user 'app'@'%' for table 'prisma_config'");
    });
    await expect(createAdapter().readDatabaseConfig(driver)).rejects.toMatchObject({
      code: 'CONTRACT.DATABASE_POLICIES_READ_FAILED',
    });
  });

  it('fails closed, naming prisma_config, when the role has no grant on prisma_config, which information_schema then hides', async () => {
    const driver = recordingDriver((sql) => {
      if (probedTable(sql) === 'prisma_config') {
        throw serverError(
          ER_TABLEACCESS_DENIED_ERROR,
          "SELECT command denied to user 'app'@'%' for table 'prisma_config'",
        );
      }
      return [];
    });
    await expect(createAdapter().readDatabaseConfig(driver)).rejects.toMatchObject({
      code: 'CONTRACT.DATABASE_POLICIES_READ_FAILED',
      why: expect.stringContaining('SELECT command denied'),
    });
  });

  it('fails, not reading an unsigned database, when the role has no grant on prisma_signatures', async () => {
    const driver = recordingDriver((sql) => {
      if (probedTable(sql) === 'prisma_signatures') {
        throw serverError(
          ER_TABLEACCESS_DENIED_ERROR,
          "SELECT command denied to user 'app'@'%' for table 'prisma_signatures'",
        );
      }
      return [];
    });
    const adapter = createAdapter();
    const failed = {
      code: 'CONTRACT.SIGNATURE_READ_FAILED',
      why: expect.stringContaining('SELECT command denied'),
    };
    await expect(adapter.readSignature(driver, 'app')).rejects.toMatchObject(failed);
    await expect(adapter.readAllSignatures(driver)).rejects.toMatchObject(failed);
  });

  it.each([
    ['refuses', ER_TABLEACCESS_DENIED_ERROR],
    ['says there is no', ER_NO_SUCH_TABLE],
  ])(
    "says the tables are behind, not that a read failed, when the role may read only the release candidates' _prisma_marker of Prisma's tables and the server %s prisma_signatures",
    async (_name, signaturesErrno) => {
      const driver = recordingDriver((sql, params) => {
        const probed = probedTable(sql);
        if (probed === 'prisma_signatures') {
          throw serverError(signaturesErrno, `The server's answer for table '${probed}'`);
        }
        if (probed === '_prisma_ledger') {
          throw serverError(
            ER_TABLEACCESS_DENIED_ERROR,
            `SELECT command denied to user 'app'@'%' for table '${probed}'`,
          );
        }
        if (probed === '_prisma_marker') return [];
        if (probed !== undefined) {
          throw serverError(ER_NO_SUCH_TABLE, `Table 'db.${probed}' doesn't exist`);
        }
        return params[0] === '_prisma_marker' ? [{ TABLE_NAME: '_prisma_marker' }] : [];
      });
      const adapter = createAdapter();
      const behind = {
        code: 'CONTRACT.PRISMA_SPACE_BEHIND',
        why: expect.stringMatching(
          signaturesErrno === ER_NO_SUCH_TABLE
            ? /^They are in the table `_prisma_marker`, where the release candidates of Prisma 8 kept them\. This release/
            : /^They are in the table `_prisma_marker`, .* unless a command of this release has already moved them .* grant this role SELECT on `prisma_signatures`, `prisma_config` and `prisma_ledger`, and revoke its grants on the table `_prisma_marker`/,
        ),
      };
      await expect(adapter.readSignature(driver, 'app')).rejects.toMatchObject(behind);
      await expect(adapter.readAllSignatures(driver)).rejects.toMatchObject(behind);
      await expect(adapter.readLedger(driver, 'app')).rejects.toMatchObject(behind);
      await expect(adapter.readDatabaseConfig(driver)).rejects.toMatchObject(behind);
    },
  );

  it("reports a failed connection after its first statement, without asking about the release candidates' tables", async () => {
    const driver = recordingDriver(() => {
      throw new Error('connect ECONNREFUSED 127.0.0.1:1');
    });
    await expect(createAdapter().readSignature(driver, 'app')).rejects.toMatchObject({
      code: 'CONTRACT.SIGNATURE_READ_FAILED',
      why: expect.stringContaining('ECONNREFUSED'),
    });
    expect(driver.statements).toEqual(['SELECT 1 FROM `prisma_signatures` LIMIT 0']);
  });

  it("fails closed when the role has no grant on the release candidates' _prisma_marker, which information_schema then hides", async () => {
    const driver = recordingDriver((sql) => {
      const probed = probedTable(sql);
      if (probed === '_prisma_marker') {
        throw serverError(
          ER_TABLEACCESS_DENIED_ERROR,
          "SELECT command denied to user 'app'@'%' for table '_prisma_marker'",
        );
      }
      if (probed !== undefined) {
        throw serverError(ER_NO_SUCH_TABLE, `Table 'db.${probed}' doesn't exist`);
      }
      return [];
    });
    const adapter = createAdapter();
    await expect(adapter.readSignature(driver, 'app')).rejects.toMatchObject({
      code: 'CONTRACT.SIGNATURE_READ_FAILED',
      why: expect.stringContaining('_prisma_marker'),
    });
    await expect(adapter.readDatabaseConfig(driver)).rejects.toMatchObject({
      code: 'CONTRACT.DATABASE_POLICIES_READ_FAILED',
      why: expect.stringContaining('_prisma_marker'),
    });
  });

  it("does not look at the release candidates' tables once the _prisma row is written, so a role need not read one a release candidate's tool created again", async () => {
    const asked: string[] = [];
    const driver = recordingDriver((sql, params) => {
      if ([sql, ...params.map(String)].some((text) => text.includes('_prisma_marker'))) {
        asked.push(sql);
      }
      if (probedTable(sql) !== undefined) return [];
      if (sql.includes('information_schema.TABLES')) return [{ TABLE_NAME: params[0] }];
      if (sql.includes('AS result')) return [{ result: '1' }];
      return [signatureRow];
    });
    const record = await createAdapter().readSignature(driver, 'app');
    expect({ storageHash: record?.storageHash, asked }).toEqual({
      storageHash: 'sha256:core',
      asked: [],
    });
  });

  it('fails, not reading an empty history, when the role has no grant on prisma_ledger', async () => {
    const driver = recordingDriver((sql) => {
      const probed = probedTable(sql);
      if (probed === 'prisma_ledger') {
        throw serverError(
          ER_TABLEACCESS_DENIED_ERROR,
          "SELECT command denied to user 'app'@'%' for table 'prisma_ledger'",
        );
      }
      if (probed !== undefined) return [];
      return [{ result: '1' }];
    });
    await expect(createAdapter().readLedger(driver, 'app')).rejects.toMatchObject({
      code: 'CONTRACT.SIGNATURE_READ_FAILED',
      why: expect.stringContaining('SELECT command denied'),
    });
  });

  it('records the policies as the one row of prisma_config', async () => {
    const params: (readonly unknown[])[] = [];
    const driver = recordingDriver((_sql, sent) => {
      params.push(sent);
      return [];
    });

    await createAdapter().recordDatabasePolicies(driver, DEFAULT_DATABASE_POLICIES);

    const stored = JSON.stringify(storedDatabasePolicies(DEFAULT_DATABASE_POLICIES));
    expect({ statements: driver.statements, params }).toEqual({
      statements: [
        'INSERT INTO `prisma_config` (id, policies) VALUES (?, ?) ON DUPLICATE KEY UPDATE policies = ?',
      ],
      params: [[1, stored, stored]],
    });
  });

  it('refuses to insert a signature before prisma_signatures exists, naming the command that creates it', async () => {
    const driver = catalogDriver([], []);
    await expect(
      createAdapter().insertSignature(driver, 'app', { storageHash: 'h', profileHash: 'p' }),
    ).rejects.toMatchObject({
      code: 'MIGRATION.PRISMA_TABLES_MISSING',
      message:
        "Prisma's own tables are missing from this database: prisma_signatures does not exist.",
    });
    expect(driver.statements.some((sql) => sql.startsWith('INSERT'))).toBe(false);
  });

  it('refuses a signature row whose invariants are not JSON', async () => {
    const driver = catalogDriver(['prisma_signatures'], [{ ...signatureRow, invariants: '[' }]);
    await expect(createAdapter().readSignature(driver, 'app')).rejects.toThrow(/corrupt/);
  });

  it('reads the ledger in the order it was written', async () => {
    const driver = catalogDriver(['prisma_ledger'], [ledgerRow]);
    expect(await createAdapter().readLedger(driver, 'app')).toEqual([
      {
        space: 'app',
        migrationName: '20240101_init',
        migrationHash: 'sha256:m',
        from: null,
        to: 'sha256:core',
        appliedAt: new Date('2024-01-02T03:04:05.678Z'),
        operationCount: 2,
      },
    ]);
    expect(driver.statements.at(-1)).toMatch(/WHERE space = \? ORDER BY id$/);
  });

  it('commits work that succeeds and rolls back work that fails', async () => {
    const adapter = createAdapter();
    const driver = recordingDriver();
    expect(await adapter.withTransaction(driver, async () => 'done')).toBe('done');
    await expect(
      adapter.withTransaction(driver, async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(driver.statements).toEqual([
      'START TRANSACTION',
      'COMMIT',
      'START TRANSACTION',
      'ROLLBACK',
    ]);
  });

  it('takes no lock inside a transaction, because holdSignatureLock takes it around the transaction', async () => {
    const adapter = createAdapter();
    const driver = recordingDriver();
    await adapter.withTransaction(driver, () => adapter.lockSignature(driver));
    expect(driver.statements).toEqual(['START TRANSACTION', 'COMMIT']);
  });

  it('holds the signature lock outside a transaction while the work it guards runs, and releases it when that work ends', async () => {
    const adapter = createAdapter();
    const driver = recordingDriver((sql) =>
      sql.startsWith('SELECT GET_LOCK') ? [{ acquired: '1' }] : [],
    );
    const held = await adapter.holdSignatureLock(driver, async () => {
      return adapter.withTransaction(driver, async () => 'signed');
    });
    await expect(
      adapter.holdSignatureLock(driver, async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');

    expect({ held, statements: driver.statements.map((sql) => sql.split('(')[0]) }).toEqual({
      held: 'signed',
      statements: [
        'SELECT GET_LOCK',
        'START TRANSACTION',
        'COMMIT',
        'SELECT RELEASE_LOCK',
        'SELECT GET_LOCK',
        'SELECT RELEASE_LOCK',
      ],
    });
  });

  it('keeps the failure of the work it guards when releasing the signature lock fails too', async () => {
    const adapter = createAdapter();
    const driver = recordingDriver((sql) => {
      if (sql.startsWith('SELECT RELEASE_LOCK')) throw new Error('Connection lost');
      return sql.startsWith('SELECT GET_LOCK') ? [{ acquired: '1' }] : [];
    });
    const fails = async () => {
      throw new Error('boom');
    };
    await expect(adapter.holdSignatureLock(driver, fails)).rejects.toThrow('boom');
    await expect(adapter.holdSignatureLock(driver, async () => 'done')).rejects.toThrow(
      'Connection lost',
    );
  });

  it('refuses to go on when another process holds the signature lock', async () => {
    const adapter = createAdapter();
    const driver = recordingDriver((sql) =>
      sql.startsWith('SELECT GET_LOCK') ? [{ acquired: '0' }] : [],
    );
    await expect(adapter.holdSignatureLock(driver, async () => 'never')).rejects.toMatchObject({
      code: 'MIGRATION.SIGNATURE_LOCK_TIMEOUT',
    });
  });

  it('advances the signature only when the locked row still holds the expected hash', async () => {
    const adapter = createAdapter();
    const stored = { core_hash: 'sha256:old', invariants: '["b"]' };
    const driver = recordingDriver((sql) => (sql.includes('FOR UPDATE') ? [stored] : []));
    const destination = { storageHash: 'sha256:new', profileHash: 'p', invariants: ['a'] };

    expect(await adapter.updateSignature(driver, 'app', 'sha256:other', destination)).toBe(false);
    expect(await adapter.updateSignature(driver, 'app', 'sha256:old', destination)).toBe(true);
    expect(driver.statements).toEqual([
      'SELECT core_hash, invariants FROM `prisma_signatures` WHERE space = ? FOR UPDATE',
      'SELECT core_hash, invariants FROM `prisma_signatures` WHERE space = ? FOR UPDATE',
      'UPDATE `prisma_signatures` SET core_hash = ?, profile_hash = ?, signed_at = CURRENT_TIMESTAMP(3), invariants = ? WHERE space = ? AND core_hash = ?',
    ]);
  });

  it('refuses query lowering', async () => {
    const adapter: SqlControlAdapter<'mysql'> = createAdapter();
    const queryLoweringRefusal = {
      code: 'RUNTIME.AST_UNSUPPORTED',
      message: 'Lowering queries is not yet supported on MySQL and MariaDB.',
      meta: { feature: 'Lowering queries' },
    };
    await expect(adapter.lowerToExecuteRequest({} as never)).rejects.toMatchObject(
      queryLoweringRefusal,
    );
    expect(() => adapter.lower({} as never, { contract: undefined })).toThrow(
      expect.objectContaining(queryLoweringRefusal),
    );
    expect(() => adapter.lower(new OtherDdl(), { contract: undefined })).toThrow(
      /cannot lower DDL/,
    );
  });

  it('refuses a DDL node MySQL does not build with a structured error', async () => {
    class ForeignDdl extends DdlNode {
      readonly kind = 'drop-type' as const;
      accept<R>(visitor: { dropType(node: ForeignDdl): R }): R {
        return visitor.dropType(this);
      }
    }
    const adapter: SqlControlAdapter<'mysql'> = createAdapter();
    const refusal = { code: 'RUNTIME.DDL_UNSUPPORTED', meta: { surface: 'control-adapter' } };
    await expect(adapter.lowerToExecuteRequest(new OtherDdl())).rejects.toMatchObject({
      ...refusal,
      message: 'The MySQL and MariaDB control adapter cannot lower the DDL node "other".',
    });
    await expect(adapter.lowerToExecuteRequest(new ForeignDdl())).rejects.toMatchObject({
      ...refusal,
      message: 'The MySQL and MariaDB control adapter cannot lower the DDL node "drop-type".',
    });
  });

  it('lowers a DDL node through the visitor it accepts, so a node from another copy of the module lowers too', async () => {
    const adapter = createAdapter();
    expect((await adapter.lowerToExecuteRequest(new CreateTableFromAnotherCopy())).sql).toBe(
      'CREATE TABLE `Copied` (\n  `id` int\n)',
    );
  });
});
