import { DatabaseSync } from 'node:sqlite';
import type { CliStructuredError } from '@internal/errors/control';
import {
  DEFAULT_DATABASE_POLICIES,
  storedDatabasePolicies,
} from '@internal/framework-components/control';
import { PrimaryKey } from '@internal/sql-schema-ir/types';
import { createSqliteBuiltinCodecLookup } from '@internal/target-sqlite/codecs';
import { describe, expect, it } from 'vitest';
import { createTestSqliteControlAdapter } from './helpers/test-control-adapter';

function createMemoryDriver() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  return {
    familyId: 'sql' as const,
    targetId: 'sqlite' as const,
    async query<Row = Record<string, unknown>>(sql: string, params?: readonly unknown[]) {
      const stmt = db.prepare(sql);
      const rows = stmt.all(...((params ?? []) as Array<string | number | null>)) as Row[];
      return { rows };
    },
    async close() {
      db.close();
    },
    db,
  };
}

describe('SqliteControlAdapter.introspect', () => {
  it('introspects empty database', async () => {
    const driver = createMemoryDriver();
    const adapter = createTestSqliteControlAdapter(createSqliteBuiltinCodecLookup());
    const schema = await adapter.introspect(driver);
    expect(schema.tables).toEqual({});
    await driver.close();
  });

  it('introspects table with columns', async () => {
    const driver = createMemoryDriver();
    driver.db.exec('CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL, bio TEXT)');
    const adapter = createTestSqliteControlAdapter(createSqliteBuiltinCodecLookup());
    const schema = await adapter.introspect(driver);

    expect(Object.keys(schema.tables)).toEqual(['users']);
    const users = schema.tables['users']!;
    expect(users.columns['id']!.typeText).toBe('integer');
    expect(users.columns['name']!.nullable).toBe(false);
    expect(users.columns['bio']!.nullable).toBe(true);
    expect(users.primaryKey).toEqual(new PrimaryKey({ columns: ['id'] }));
    await driver.close();
  });

  it('introspects composite primary key', async () => {
    const driver = createMemoryDriver();
    driver.db.exec('CREATE TABLE kv (ns TEXT, key TEXT, val TEXT, PRIMARY KEY (ns, key))');
    const adapter = createTestSqliteControlAdapter(createSqliteBuiltinCodecLookup());
    const schema = await adapter.introspect(driver);

    expect(schema.tables['kv']!.primaryKey).toEqual(new PrimaryKey({ columns: ['ns', 'key'] }));
    await driver.close();
  });

  it('carries the data type of each column, and a literal default read with the contract codec', async () => {
    const driver = createMemoryDriver();
    driver.db.exec(
      "CREATE TABLE docs (status TEXT NOT NULL DEFAULT 'draft', n INTEGER DEFAULT 5, at TEXT DEFAULT '2024-01-01T00:00:00Z', note TEXT DEFAULT 'kept')",
    );
    const contract = {
      storage: {
        namespaces: {
          main: {
            entries: {
              table: {
                docs: {
                  columns: {
                    status: { codecId: 'sqlite/text@1' },
                    n: { codecId: 'sqlite/integer@1' },
                    at: { codecId: 'sqlite/datetime@1' },
                  },
                },
              },
            },
          },
        },
      },
    };
    const adapter = createTestSqliteControlAdapter(createSqliteBuiltinCodecLookup());
    const schema = await adapter.introspect(driver, contract);
    const columns = schema.tables['docs']!.columns;

    expect({
      statusType: columns['status']!.storedType?.id,
      status: columns['status']!.resolvedDefault,
      nType: columns['n']!.storedType?.id,
      n: columns['n']!.resolvedDefault,
      at: columns['at']!.resolvedDefault,
      atValue: columns['at']!.defaultValue,
      note: columns['note']!.resolvedDefault,
    }).toMatchObject({
      statusType: 'sqlite/text',
      status: { kind: 'literal', value: 'draft' },
      nType: 'sqlite/integer',
      n: { kind: 'literal', value: '5' },
      at: { kind: 'literal', value: '2024-01-01T00:00:00.000Z' },
      atValue: { type: 'sqlite/datetime', value: '2024-01-01T00:00:00.000Z' },
      note: undefined,
    });
    await driver.close();
  });

  it('reads an INTEGER PRIMARY KEY AUTOINCREMENT column as an autoincrement() default', async () => {
    const driver = createMemoryDriver();
    driver.db.exec('CREATE TABLE "counter" ("id" integer primary key autoincrement, "n" INTEGER)');
    driver.db.exec('CREATE TABLE "plain" ("id" INTEGER PRIMARY KEY, "n" INTEGER)');
    driver.db.exec(
      `CREATE TABLE "lookalike" ("id" INTEGER PRIMARY KEY, "autoincrement" TEXT DEFAULT 'AUTOINCREMENT', "x" TEXT) -- AUTOINCREMENT`,
    );
    const adapter = createTestSqliteControlAdapter(createSqliteBuiltinCodecLookup());
    const schema = await adapter.introspect(driver);
    const defaultOf = (table: string, column: string) =>
      schema.tables[table]!.columns[column]!.resolvedDefault;

    expect({
      counterId: defaultOf('counter', 'id'),
      counterN: defaultOf('counter', 'n'),
      plainId: defaultOf('plain', 'id'),
      lookalikeId: defaultOf('lookalike', 'id'),
    }).toEqual({
      counterId: { kind: 'function', expression: 'autoincrement()' },
      counterN: undefined,
      plainId: undefined,
      lookalikeId: undefined,
    });
    await driver.close();
  });

  it('reports each column type as PRAGMA table_info gives it', async () => {
    const driver = createMemoryDriver();
    driver.db.exec('CREATE TABLE t (id INTEGER, label VARCHAR(20), price Decimal(10, 2))');
    const adapter = createTestSqliteControlAdapter(createSqliteBuiltinCodecLookup());
    const schema = await adapter.introspect(driver);
    const columns = schema.tables['t']!.columns;

    const reported = (text: string) => ({
      text,
      kind: undefined,
      schema: undefined,
      name: undefined,
    });
    expect({
      id: columns['id']!.reportedType,
      label: columns['label']!.reportedType,
      price: columns['price']!.reportedType,
    }).toEqual({
      id: reported('INTEGER'),
      label: reported('VARCHAR(20)'),
      price: reported('Decimal(10, 2)'),
    });
    await driver.close();
  });

  it('introspects foreign keys', async () => {
    const driver = createMemoryDriver();
    driver.db.exec('CREATE TABLE authors (id INTEGER PRIMARY KEY)');
    driver.db.exec(
      'CREATE TABLE posts (id INTEGER PRIMARY KEY, author_id INTEGER REFERENCES authors(id) ON DELETE CASCADE)',
    );
    const adapter = createTestSqliteControlAdapter(createSqliteBuiltinCodecLookup());
    const schema = await adapter.introspect(driver);

    const fks = schema.tables['posts']!.foreignKeys;
    expect(fks).toHaveLength(1);
    expect(fks[0]!.columns).toEqual(['author_id']);
    expect(fks[0]!.referencedTable).toBe('authors');
    expect(fks[0]!.referencedColumns).toEqual(['id']);
    expect(fks[0]!.onDelete).toBe('cascade');
    expect(fks[0]!.dependsOn).toEqual([
      [
        { nodeKind: 'sql-schema', id: 'database' },
        { nodeKind: 'sql-table', id: 'authors' },
      ],
      [
        { nodeKind: 'sql-schema', id: 'database' },
        { nodeKind: 'sql-table', id: 'posts' },
        { nodeKind: 'sql-column', id: 'column:author_id' },
      ],
    ]);
    await driver.close();
  });

  it('introspects indexes', async () => {
    const driver = createMemoryDriver();
    driver.db.exec('CREATE TABLE t (a TEXT, b TEXT)');
    driver.db.exec('CREATE INDEX idx_t_a ON t (a)');
    driver.db.exec('CREATE UNIQUE INDEX idx_t_b ON t (b)');
    const adapter = createTestSqliteControlAdapter(createSqliteBuiltinCodecLookup());
    const schema = await adapter.introspect(driver);

    const indexes = schema.tables['t']!.indexes;
    expect(indexes).toHaveLength(2);
    const idxA = indexes.find((i) => i.name === 'idx_t_a');
    expect(idxA!.columns).toEqual(['a']);
    expect(idxA!.unique).toBe(false);
    const idxB = indexes.find((i) => i.name === 'idx_t_b');
    expect(idxB!.columns).toEqual(['b']);
    expect(idxB!.unique).toBe(true);
    await driver.close();
  });

  it('stamps partial: true on a partial unique index and partial: false on total indexes', async () => {
    const driver = createMemoryDriver();
    driver.db.exec('CREATE TABLE t (a TEXT, b TEXT, archived INTEGER)');
    driver.db.exec('CREATE UNIQUE INDEX idx_t_a_total ON t (a)');
    driver.db.exec('CREATE UNIQUE INDEX idx_t_b_active ON t (b) WHERE archived = 0');
    const adapter = createTestSqliteControlAdapter(createSqliteBuiltinCodecLookup());
    const schema = await adapter.introspect(driver);

    const indexes = schema.tables['t']!.indexes;
    const totalIdx = indexes.find((i) => i.name === 'idx_t_a_total');
    const partialIdx = indexes.find((i) => i.name === 'idx_t_b_active');
    expect(totalIdx!.partial).toBe(false);
    expect(partialIdx!.partial).toBe(true);
    // Partiality stays out of JSON so serialized schema snapshots and differ
    // semantics are unchanged.
    expect(JSON.parse(JSON.stringify(partialIdx))).not.toHaveProperty('partial');
    expect(JSON.parse(JSON.stringify(totalIdx))).not.toHaveProperty('partial');
    await driver.close();
  });

  it('introspects unique constraints', async () => {
    const driver = createMemoryDriver();
    driver.db.exec('CREATE TABLE t (a TEXT, b TEXT, UNIQUE (a, b))');
    const adapter = createTestSqliteControlAdapter(createSqliteBuiltinCodecLookup());
    const schema = await adapter.introspect(driver);

    const uniques = schema.tables['t']!.uniques;
    expect(uniques).toHaveLength(1);
    expect(uniques[0]!.columns).toEqual(['a', 'b']);
    await driver.close();
  });

  it('excludes sqlite_ internal tables', async () => {
    const driver = createMemoryDriver();
    driver.db.exec('CREATE TABLE user_data (id INTEGER PRIMARY KEY)');
    const adapter = createTestSqliteControlAdapter(createSqliteBuiltinCodecLookup());
    const schema = await adapter.introspect(driver);

    expect(Object.keys(schema.tables)).toEqual(['user_data']);
    await driver.close();
  });

  it('introspects column defaults', async () => {
    const driver = createMemoryDriver();
    driver.db.exec(
      "CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT DEFAULT 'anon', active INTEGER DEFAULT 1)",
    );
    const adapter = createTestSqliteControlAdapter(createSqliteBuiltinCodecLookup());
    const schema = await adapter.introspect(driver);

    expect(schema.tables['t']!.columns['name']!.default).toBe("'anon'");
    expect(schema.tables['t']!.columns['active']!.default).toBe('1');
    await driver.close();
  });
});

describe('SqliteControlAdapter.signatureLocation', () => {
  it('names its signature table', () => {
    const adapter = createTestSqliteControlAdapter(createSqliteBuiltinCodecLookup());
    expect(adapter.signatureLocation).toBe('_prisma_marker');
  });
});

describe("SqliteControlAdapter's database config", () => {
  const SIGNATURE_TABLE_SQL = `
    CREATE TABLE _prisma_marker (
      space TEXT PRIMARY KEY,
      core_hash TEXT NOT NULL,
      profile_hash TEXT NOT NULL,
      contract_json TEXT,
      canonical_version INTEGER,
      updated_at TEXT NOT NULL,
      app_tag TEXT,
      meta TEXT NOT NULL DEFAULT '{}',
      invariants TEXT NOT NULL DEFAULT '[]'
    )
  `;

  function signatureRow(space: string, meta: string) {
    return `INSERT INTO _prisma_marker (space, core_hash, profile_hash, updated_at, meta)
      VALUES ('${space}', 'abc', 'def', '2024-01-01T00:00:00.000Z', '${meta}')`;
  }

  const adapter = createTestSqliteControlAdapter(createSqliteBuiltinCodecLookup());

  it("names the application space's signature as where the policies are recorded", () => {
    expect(adapter.databaseConfigLocation).toBe(
      "the application space's contract signature in _prisma_marker",
    );
  });

  it("reads the policies from the application space's signature", async () => {
    const driver = createMemoryDriver();
    driver.db.exec(SIGNATURE_TABLE_SQL);
    driver.db.exec(signatureRow('app', '{"policies":{"change":["migrate"]}}'));
    driver.db.exec(signatureRow('ext', '{"policies":{"change":["reconcile"]}}'));

    await expect(adapter.readDatabaseConfig(driver)).resolves.toEqual({
      policies: { change: ['migrate'] },
    });
    await driver.close();
  });

  it('records no policies when there is no application signature', async () => {
    const driver = createMemoryDriver();
    driver.db.exec(SIGNATURE_TABLE_SQL);

    await expect(adapter.readDatabaseConfig(driver)).resolves.toEqual({ policies: undefined });
    await driver.close();
  });

  it("records the policies in the application space's signature, keeping its other meta and its signature", async () => {
    const driver = createMemoryDriver();
    driver.db.exec(SIGNATURE_TABLE_SQL);
    driver.db.exec(signatureRow('app', '{"policies":{"change":["reconcile"]},"note":"kept"}'));
    const before = await adapter.readSignature(driver, 'app');

    await adapter.recordDatabasePolicies(driver, DEFAULT_DATABASE_POLICIES);

    const after = await adapter.readSignature(driver, 'app');
    expect({
      meta: after?.meta,
      storageHash: after?.storageHash,
      updatedAt: after?.updatedAt,
    }).toEqual({
      meta: { note: 'kept', policies: storedDatabasePolicies(DEFAULT_DATABASE_POLICIES) },
      storageHash: before?.storageHash,
      updatedAt: before?.updatedAt,
    });
    await driver.close();
  });

  it('refuses to record the policies, writing nothing, when there is no application signature', async () => {
    const driver = createMemoryDriver();
    driver.db.exec(SIGNATURE_TABLE_SQL);
    driver.db.exec(signatureRow('ext', '{}'));

    await expect(adapter.recordDatabasePolicies(driver, DEFAULT_DATABASE_POLICIES)).rejects.toThrow(
      'this database has none to record them in',
    );
    expect(driver.db.prepare('SELECT space FROM _prisma_marker').all()).toEqual([{ space: 'ext' }]);
    await driver.close();
  });

  it('records no policies when there is no signature table', async () => {
    const driver = createMemoryDriver();

    await expect(adapter.readDatabaseConfig(driver)).resolves.toEqual({ policies: undefined });
    await driver.close();
  });
});

describe('SqliteControlAdapter.readSignature', () => {
  it('throws CONTRACT.SIGNATURE_ROW_CORRUPT when signature row fails validation', async () => {
    const driver = createMemoryDriver();
    driver.db.exec(`
      CREATE TABLE _prisma_marker (
        space TEXT PRIMARY KEY,
        core_hash TEXT NOT NULL,
        profile_hash TEXT NOT NULL,
        contract_json TEXT,
        canonical_version INTEGER,
        updated_at TEXT NOT NULL,
        app_tag TEXT,
        meta TEXT NOT NULL DEFAULT '{}',
        invariants TEXT NOT NULL DEFAULT '[]'
      )
    `);
    driver.db.exec(`
      INSERT INTO _prisma_marker (
        space, core_hash, profile_hash, updated_at, meta, invariants
      ) VALUES (
        'app', 'abc', 'def', '2024-01-01T00:00:00.000Z', '{}', 'not-an-array'
      )
    `);

    const adapter = createTestSqliteControlAdapter(createSqliteBuiltinCodecLookup());
    await expect(adapter.readSignature(driver, 'app')).rejects.toSatisfy((err: unknown) => {
      expect((err as CliStructuredError).toEnvelope().code).toBe('CONTRACT.SIGNATURE_ROW_CORRUPT');
      return true;
    });
    await driver.close();
  });
});
