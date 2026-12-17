import { DatabaseSync } from 'node:sqlite';
import type { CliStructuredError } from '@internal/errors/control';
import {
  DEFAULT_DATABASE_POLICIES,
  storedDatabasePolicies,
} from '@internal/framework-components/control';
import { PrimaryKey, type SqlIndexIR } from '@internal/sql-schema-ir/types';
import { createSqliteBuiltinCodecLookup } from '@internal/target-sqlite/codecs';
import { describe, expect, it } from 'vitest';
import { PRISMA_TABLES_SQL, RELEASE_CANDIDATE_TABLES_SQL } from './helpers/prisma-tables';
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

function storedIndexSql(driver: ReturnType<typeof createMemoryDriver>, name: string) {
  return driver.db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?")
    .get(name)?.['sql'];
}

function indexShape(index: SqlIndexIR) {
  return { ...index, partial: index.partial, dependsOn: index.dependsOn };
}

function columnChains(table: string, columns: readonly string[]) {
  return columns.map((column) => [
    { nodeKind: 'sql-schema', id: 'database' },
    { nodeKind: 'sql-table', id: table },
    { nodeKind: 'sql-column', id: `column:${column}` },
  ]);
}

describe('SqliteControlAdapter.introspect', () => {
  it('introspects empty database', async () => {
    const driver = createMemoryDriver();
    const adapter = createTestSqliteControlAdapter(createSqliteBuiltinCodecLookup());
    const schema = await adapter.introspect(driver);
    expect(schema.tables).toEqual({});
    await driver.close();
  });

  it('records the version of the SQLite library that opened the database', async () => {
    const driver = createMemoryDriver();
    const adapter = createTestSqliteControlAdapter(createSqliteBuiltinCodecLookup());
    const schema = await adapter.introspect(driver);
    const library = driver.db.prepare('SELECT sqlite_version() AS version').get();
    expect(schema.databaseVersionText).toBe(library?.['version']);
    expect(schema.databaseVersionText).toMatch(/^3\.\d+\.\d+$/);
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

  it('reads an index with an expression part as an expression index over its whole element list', async () => {
    const driver = createMemoryDriver();
    driver.db.exec('CREATE TABLE t (a TEXT, b TEXT)');
    driver.db.exec('CREATE INDEX idx_t_lower_a ON t (lower(a))');
    driver.db.exec('CREATE INDEX idx_t_b_lower_a ON t (b, lower(a))');
    const adapter = createTestSqliteControlAdapter(createSqliteBuiltinCodecLookup());
    const schema = await adapter.introspect(driver);

    expect(storedIndexSql(driver, 'idx_t_lower_a')).toBe(
      'CREATE INDEX idx_t_lower_a ON t (lower(a))',
    );
    expect(storedIndexSql(driver, 'idx_t_b_lower_a')).toBe(
      'CREATE INDEX idx_t_b_lower_a ON t (b, lower(a))',
    );
    expect(schema.tables['t']!.indexes.map(indexShape)).toEqual([
      {
        nodeKind: 'sql-index',
        name: 'idx_t_b_lower_a',
        unique: false,
        expression: 'b, lower(a)',
        partial: false,
        dependsOn: columnChains('t', ['a', 'b']),
      },
      {
        nodeKind: 'sql-index',
        name: 'idx_t_lower_a',
        unique: false,
        expression: 'lower(a)',
        partial: false,
        dependsOn: columnChains('t', ['a', 'b']),
      },
    ]);
    await driver.close();
  });

  it.each([
    {
      shape: 'double-quoted identifiers holding parentheses',
      createTable: 'CREATE TABLE "t)y" ("a b" TEXT, c TEXT)',
      createIndex: 'CREATE INDEX "i(x" ON "t)y" ("a b", lower("a b"))',
      stored: 'CREATE INDEX "i(x" ON "t)y" ("a b", lower("a b"))',
      table: 't)y',
      columns: ['a b', 'c'],
      index: { name: 'i(x', unique: false, partial: false, expression: '"a b", lower("a b")' },
    },
    {
      shape: 'backtick-quoted identifiers holding parentheses',
      createTable: 'CREATE TABLE `t)y` (`c)` TEXT)',
      createIndex: 'CREATE INDEX `i)z` ON `t)y` (`c)`, upper(`c)`))',
      stored: 'CREATE INDEX `i)z` ON `t)y` (`c)`, upper(`c)`))',
      table: 't)y',
      columns: ['c)'],
      index: { name: 'i)z', unique: false, partial: false, expression: '`c)`, upper(`c)`)' },
    },
    {
      shape: 'bracket-quoted identifiers holding parentheses',
      createTable: 'CREATE TABLE [t)y] ([d (e] TEXT)',
      createIndex: 'CREATE INDEX [i(w] ON [t)y] ([d (e], length([d (e]))',
      stored: 'CREATE INDEX [i(w] ON [t)y] ([d (e], length([d (e]))',
      table: 't)y',
      columns: ['d (e'],
      index: { name: 'i(w', unique: false, partial: false, expression: '[d (e], length([d (e])' },
    },
    {
      shape: 'COLLATE, DESC and ASC',
      createTable: 'CREATE TABLE t (a TEXT, b TEXT)',
      createIndex: 'CREATE INDEX i ON t (lower(a) COLLATE NOCASE DESC, b ASC)',
      stored: 'CREATE INDEX i ON t (lower(a) COLLATE NOCASE DESC, b ASC)',
      table: 't',
      columns: ['a', 'b'],
      index: {
        name: 'i',
        unique: false,
        partial: false,
        expression: 'lower(a) COLLATE NOCASE DESC, b ASC',
      },
    },
    {
      shape: 'nested parentheses',
      createTable: 'CREATE TABLE t (a TEXT, b TEXT)',
      createIndex: "CREATE INDEX i ON t (coalesce(nullif(a, ''), (b || 'x')))",
      stored: "CREATE INDEX i ON t (coalesce(nullif(a, ''), (b || 'x')))",
      table: 't',
      columns: ['a', 'b'],
      index: {
        name: 'i',
        unique: false,
        partial: false,
        expression: "coalesce(nullif(a, ''), (b || 'x'))",
      },
    },
    {
      shape: 'string literals holding parentheses and quotes',
      createTable: 'CREATE TABLE t (a TEXT)',
      createIndex: "CREATE INDEX i ON t (instr(a, ')'), replace(a, '''', '('))",
      stored: "CREATE INDEX i ON t (instr(a, ')'), replace(a, '''', '('))",
      table: 't',
      columns: ['a'],
      index: {
        name: 'i',
        unique: false,
        partial: false,
        expression: "instr(a, ')'), replace(a, '''', '(')",
      },
    },
    {
      shape: 'a WHERE clause, which the element list stops before',
      createTable: 'CREATE TABLE t (a TEXT, b TEXT, c INTEGER)',
      createIndex: 'CREATE INDEX i ON t (lower(a)) WHERE b IS NOT NULL AND (c > 0)',
      stored: 'CREATE INDEX i ON t (lower(a)) WHERE b IS NOT NULL AND (c > 0)',
      table: 't',
      columns: ['a', 'b', 'c'],
      index: { name: 'i', unique: false, partial: true, expression: 'lower(a)' },
    },
    {
      shape: 'UNIQUE',
      createTable: 'CREATE TABLE t (a TEXT)',
      createIndex: 'CREATE UNIQUE INDEX i ON t (lower(a))',
      stored: 'CREATE UNIQUE INDEX i ON t (lower(a))',
      table: 't',
      columns: ['a'],
      index: { name: 'i', unique: true, partial: false, expression: 'lower(a)' },
    },
    {
      shape: 'line breaks and comments',
      createTable: 'CREATE TABLE t (a TEXT, b TEXT)',
      createIndex:
        'CREATE INDEX /* ( */ i -- ( comment\n  ON t (\n    lower(a), -- trailing ) comment\n    /* ( block */ b\n  )',
      stored:
        'CREATE INDEX i -- ( comment\n  ON t (\n    lower(a), -- trailing ) comment\n    /* ( block */ b\n  )',
      table: 't',
      columns: ['a', 'b'],
      index: {
        name: 'i',
        unique: false,
        partial: false,
        expression: 'lower(a), -- trailing ) comment\n    /* ( block */ b',
      },
    },
    {
      shape: 'IF NOT EXISTS and a schema name, which SQLite drops from the stored statement',
      createTable: 'CREATE TABLE t (a TEXT)',
      createIndex: 'create index if not exists main.i on t(  lower(a)  )',
      stored: 'CREATE INDEX i on t(  lower(a)  )',
      table: 't',
      columns: ['a'],
      index: { name: 'i', unique: false, partial: false, expression: 'lower(a)' },
    },
  ])(
    'reads the element list of an expression index with $shape as SQLite stores it',
    async ({ createTable, createIndex, stored, table, columns, index }) => {
      const driver = createMemoryDriver();
      driver.db.exec(createTable);
      driver.db.exec(createIndex);
      const adapter = createTestSqliteControlAdapter(createSqliteBuiltinCodecLookup());
      const schema = await adapter.introspect(driver);

      expect(storedIndexSql(driver, index.name)).toBe(stored);
      expect(schema.tables[table]!.indexes.map(indexShape)).toEqual([
        { nodeKind: 'sql-index', ...index, dependsOn: columnChains(table, columns) },
      ]);
      await driver.close();
    },
  );

  it('reads a column-only index as its columns', async () => {
    const driver = createMemoryDriver();
    driver.db.exec('CREATE TABLE t (a TEXT, b TEXT, c TEXT)');
    driver.db.exec('CREATE INDEX i ON t (a, b)');
    const adapter = createTestSqliteControlAdapter(createSqliteBuiltinCodecLookup());
    const schema = await adapter.introspect(driver);

    expect(storedIndexSql(driver, 'i')).toBe('CREATE INDEX i ON t (a, b)');
    expect(schema.tables['t']!.indexes.map(indexShape)).toEqual([
      {
        nodeKind: 'sql-index',
        name: 'i',
        unique: false,
        columns: ['a', 'b'],
        partial: false,
        dependsOn: columnChains('t', ['a', 'b']),
      },
    ]);
    await driver.close();
  });

  it('reads each key column of an index with the direction SQLite stores, leaving out the rowid it appends', async () => {
    const driver = createMemoryDriver();
    driver.db.exec('CREATE TABLE t (a TEXT, b TEXT, c TEXT)');
    driver.db.exec('CREATE INDEX idx_t_abc ON t (a, b DESC, c ASC)');
    driver.db.exec('CREATE UNIQUE INDEX idx_t_c ON t (c DESC)');
    const adapter = createTestSqliteControlAdapter(createSqliteBuiltinCodecLookup());
    const schema = await adapter.introspect(driver);

    expect({
      keyColumns: driver.db
        .prepare('SELECT name, "desc", "key" FROM pragma_index_xinfo(\'idx_t_abc\') ORDER BY seqno')
        .all(),
      indexes: schema.tables['t']!.indexes.map(({ name, columns, unique }) => ({
        name,
        columns,
        unique,
      })).sort((x, y) => x.name.localeCompare(y.name)),
    }).toEqual({
      keyColumns: [
        { name: 'a', desc: 0, key: 1 },
        { name: 'b', desc: 1, key: 1 },
        { name: 'c', desc: 0, key: 1 },
        { name: null, desc: 0, key: 0 },
      ],
      indexes: [
        {
          name: 'idx_t_abc',
          columns: ['a', { name: 'b', direction: 'desc' }, 'c'],
          unique: false,
        },
        { name: 'idx_t_c', columns: [{ name: 'c', direction: 'desc' }], unique: true },
      ],
    });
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

  it.each([
    'CREATE INDEX idx_t_lower ON t (lower(a))',
    'CREATE INDEX idx_t_lower ON t (b DESC, lower(a))',
  ])(
    'throws on an index on an expression, whose column SQLite reports without a name: %s',
    async (ddl) => {
      const driver = createMemoryDriver();
      driver.db.exec('CREATE TABLE t (a TEXT, b TEXT)');
      driver.db.exec(ddl);
      const adapter = createTestSqliteControlAdapter(createSqliteBuiltinCodecLookup());

      await expect(adapter.introspect(driver)).rejects.toThrow(
        'SqlIndexIR "idx_t_lower": an object column must carry a direction or nulls and only name, direction and nulls keys.',
      );
      await driver.close();
    },
  );

  it('reads a UNIQUE table constraint by the names of its columns, as a unique constraint has no ordering', async () => {
    const driver = createMemoryDriver();
    driver.db.exec('CREATE TABLE t (a TEXT, b TEXT, UNIQUE (a DESC, b))');
    const adapter = createTestSqliteControlAdapter(createSqliteBuiltinCodecLookup());
    const schema = await adapter.introspect(driver);

    expect({
      stored: driver.db.prepare("SELECT sql FROM sqlite_master WHERE name = 't'").get(),
      uniques: schema.tables['t']!.uniques.map(({ columns }) => columns),
      indexes: schema.tables['t']!.indexes,
    }).toEqual({
      stored: { sql: 'CREATE TABLE t (a TEXT, b TEXT, UNIQUE (a DESC, b))' },
      uniques: [['a', 'b']],
      indexes: [],
    });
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
    expect(adapter.signatureLocation).toBe('prisma_signatures');
  });
});

function signatureRow(space: string) {
  return `INSERT INTO prisma_signatures (space, core_hash, profile_hash) VALUES ('${space}', 'abc', 'def')`;
}

describe("SqliteControlAdapter's database config", () => {
  const adapter = createTestSqliteControlAdapter(createSqliteBuiltinCodecLookup());

  it('names the table prisma_config as where the policies are recorded', () => {
    expect(adapter.databaseConfigLocation).toBe('the table prisma_config');
  });

  it('reads the policies from prisma_config, whatever the signatures hold', async () => {
    const driver = createMemoryDriver();
    driver.db.exec(PRISMA_TABLES_SQL);
    driver.db.exec(`INSERT INTO prisma_config (policies) VALUES ('{"change":["migrate"]}')`);

    await expect(adapter.readDatabaseConfig(driver)).resolves.toEqual({
      policies: { change: ['migrate'] },
    });
    await driver.close();
  });

  it('records no policies when prisma_config has no row', async () => {
    const driver = createMemoryDriver();
    driver.db.exec(PRISMA_TABLES_SQL);
    driver.db.exec(signatureRow('app'));

    await expect(adapter.readDatabaseConfig(driver)).resolves.toEqual({ policies: undefined });
    await driver.close();
  });

  it('returns policies that are not JSON as their text, which the framework reports as unreadable', async () => {
    const driver = createMemoryDriver();
    driver.db.exec(PRISMA_TABLES_SQL);
    driver.db.exec(`INSERT INTO prisma_config (policies) VALUES ('not json')`);

    await expect(adapter.readDatabaseConfig(driver)).resolves.toEqual({ policies: 'not json' });
    await driver.close();
  });

  it('records the policies as the one row of prisma_config, leaving the signatures as they are', async () => {
    const driver = createMemoryDriver();
    driver.db.exec(PRISMA_TABLES_SQL);
    driver.db.exec(signatureRow('app'));
    const before = await adapter.readSignature(driver, 'app');

    await adapter.recordDatabasePolicies(driver, {
      ...DEFAULT_DATABASE_POLICIES,
      change: ['migrate'],
    });
    await adapter.recordDatabasePolicies(driver, DEFAULT_DATABASE_POLICIES);

    expect({
      rows: driver.db.prepare('SELECT id FROM prisma_config').all(),
      policies: (await adapter.readDatabaseConfig(driver)).policies,
      signature: await adapter.readSignature(driver, 'app'),
    }).toEqual({
      rows: [{ id: 1 }],
      policies: storedDatabasePolicies(DEFAULT_DATABASE_POLICIES),
      signature: before,
    });
    await driver.close();
  });

  it('fails, naming prisma_config, when the table has no policies column, never reading the defaults', async () => {
    const driver = createMemoryDriver();
    driver.db.exec('CREATE TABLE prisma_config (id INTEGER PRIMARY KEY, settings TEXT)');

    await expect(adapter.readDatabaseConfig(driver)).rejects.toMatchObject({
      code: 'CONTRACT.DATABASE_POLICIES_READ_FAILED',
      meta: { databaseConfigLocation: 'the table prisma_config' },
    });
    await driver.close();
  });

  it('records no policies when there is no prisma_config table', async () => {
    const driver = createMemoryDriver();

    await expect(adapter.readDatabaseConfig(driver)).resolves.toEqual({ policies: undefined });
    await driver.close();
  });
});

describe('SqliteControlAdapter on a database whose tables a release candidate of Prisma 8 left', () => {
  const adapter = createTestSqliteControlAdapter(createSqliteBuiltinCodecLookup());

  async function withReleaseCandidateTables<T>(
    read: (driver: ReturnType<typeof createMemoryDriver>) => Promise<T>,
  ): Promise<T> {
    const driver = createMemoryDriver();
    driver.db.exec(RELEASE_CANDIDATE_TABLES_SQL);
    try {
      return await read(driver);
    } finally {
      await driver.close();
    }
  }

  const behind = { code: 'CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND' };

  it('reports the records behind from every read of the signatures, the ledger and the config', async () => {
    await withReleaseCandidateTables(async (driver) => {
      await expect(adapter.readSignature(driver, 'app')).rejects.toMatchObject(behind);
      await expect(adapter.readAllSignatures(driver)).rejects.toMatchObject(behind);
      await expect(adapter.readLedger(driver)).rejects.toMatchObject(behind);
      await expect(adapter.readDatabaseConfig(driver)).rejects.toMatchObject(behind);
    });
  });

  it("names both of the release candidates' tables when both are there", async () => {
    await withReleaseCandidateTables(async (driver) => {
      await expect(adapter.readAllSignatures(driver)).rejects.toMatchObject({
        why: expect.stringMatching(
          /^The database still has the tables `_prisma_marker` and `_prisma_ledger`, where/,
        ),
      });
    });
  });

  it("names only the release candidates' table the database still has", async () => {
    await withReleaseCandidateTables(async (driver) => {
      driver.db.exec('DROP TABLE "_prisma_ledger"');

      await expect(adapter.readAllSignatures(driver)).rejects.toMatchObject({
        why: 'The database still has the table `_prisma_marker`, where the release candidates of Prisma 8 kept them, and Prisma has not yet moved them to where this release keeps them, `prisma_signatures`, `prisma_config` and `prisma_ledger`. Until it has, this release cannot read which contract the database matches.',
      });
    });
  });

  it("tells the runtime client's read apart from a database with no signature", async () => {
    await withReleaseCandidateTables(async (driver) => {
      await expect(adapter.readSignatureDiscriminated(driver, 'app')).resolves.toEqual({
        kind: 'earlier-contract',
      });
    });
  });

  it('reads no row and no ledger for the _prisma space, whose first migration moves the tables', async () => {
    await withReleaseCandidateTables(async (driver) => {
      expect({
        signature: await adapter.readSignature(driver, '_prisma'),
        ledger: await adapter.readLedger(driver, '_prisma'),
      }).toEqual({ signature: null, ledger: [] });
    });
  });
});

describe("SqliteControlAdapter's writes before Prisma's own tables exist", () => {
  it('refuses to insert a signature, naming the missing table', async () => {
    const driver = createMemoryDriver();
    const adapter = createTestSqliteControlAdapter(createSqliteBuiltinCodecLookup());

    await expect(
      adapter.insertSignature(driver, 'app', { storageHash: 'abc', profileHash: 'def' }),
    ).rejects.toMatchObject({
      code: 'MIGRATION.PRISMA_TABLES_MISSING',
      message:
        "Prisma's own tables are missing from this database: prisma_signatures does not exist.",
    });
    await driver.close();
  });
});

describe("SqliteControlAdapter.introspect and Prisma's own tables", () => {
  it("leaves out Prisma's own tables and the release candidates' ones", async () => {
    const driver = createMemoryDriver();
    driver.db.exec(PRISMA_TABLES_SQL);
    driver.db.exec(RELEASE_CANDIDATE_TABLES_SQL);
    driver.db.exec('CREATE TABLE user_data (id INTEGER PRIMARY KEY)');
    const adapter = createTestSqliteControlAdapter(createSqliteBuiltinCodecLookup());

    expect(Object.keys((await adapter.introspect(driver)).tables)).toEqual(['user_data']);
    await driver.close();
  });
});

describe('SqliteControlAdapter.introspect and migration tool tables', () => {
  function contractDeclaringTables(tables: readonly string[]): unknown {
    return {
      storage: {
        namespaces: {
          main: { entries: { table: Object.fromEntries(tables.map((name) => [name, {}])) } },
        },
      },
    };
  }

  async function introspectedTables(contract?: unknown): Promise<readonly string[]> {
    const driver = createMemoryDriver();
    driver.db.exec('CREATE TABLE "_prisma_migrations" ("id" TEXT PRIMARY KEY)');
    driver.db.exec('CREATE TABLE "user" ("id" INTEGER PRIMARY KEY)');
    const adapter = createTestSqliteControlAdapter(createSqliteBuiltinCodecLookup());
    const tables = Object.keys((await adapter.introspect(driver, contract)).tables);
    await driver.close();
    return tables;
  }

  it('leaves out _prisma_migrations when no contract is given', async () => {
    expect(await introspectedTables()).toEqual(['user']);
  });

  it('leaves out _prisma_migrations when the contract does not declare it', async () => {
    expect(await introspectedTables(contractDeclaringTables(['user']))).toEqual(['user']);
  });

  it('keeps _prisma_migrations when the contract declares a table of that name', async () => {
    expect(
      await introspectedTables(contractDeclaringTables(['_prisma_migrations', 'user'])),
    ).toEqual(['_prisma_migrations', 'user']);
  });
});

describe("SqliteControlAdapter's read of the _prisma space's own row", () => {
  it('reads the row through columns whose names differ only in case, as SQLite compares them', async () => {
    const driver = createMemoryDriver();
    driver.db.exec(`
      CREATE TABLE prisma_signatures (
        SPACE TEXT NOT NULL PRIMARY KEY,
        CORE_HASH TEXT NOT NULL,
        PROFILE_HASH TEXT NOT NULL,
        INVARIANTS TEXT NOT NULL DEFAULT '[]',
        SIGNED_AT TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      )
    `);
    driver.db.exec(
      `INSERT INTO prisma_signatures (space, core_hash, profile_hash) VALUES ('_prisma', 'abc', 'def')`,
    );
    const adapter = createTestSqliteControlAdapter(createSqliteBuiltinCodecLookup());

    expect((await adapter.readSignature(driver, '_prisma'))?.storageHash).toBe('abc');
    await driver.close();
  });
});

describe('SqliteControlAdapter.readSignature', () => {
  it('throws CONTRACT.SIGNATURE_ROW_CORRUPT when signature row fails validation', async () => {
    const driver = createMemoryDriver();
    driver.db.exec(PRISMA_TABLES_SQL);
    driver.db.exec(`
      INSERT INTO prisma_signatures (space, core_hash, profile_hash, invariants)
      VALUES ('app', 'abc', 'def', 'not-an-array')
    `);

    const adapter = createTestSqliteControlAdapter(createSqliteBuiltinCodecLookup());
    await expect(adapter.readSignature(driver, 'app')).rejects.toSatisfy((err: unknown) => {
      expect((err as CliStructuredError).toEnvelope()).toMatchObject({
        code: 'CONTRACT.SIGNATURE_ROW_CORRUPT',
        meta: { spaceId: 'app' },
      });
      return true;
    });
    await driver.close();
  });
});
