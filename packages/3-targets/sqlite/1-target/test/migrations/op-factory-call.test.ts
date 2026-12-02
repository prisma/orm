import type { SqlSlot } from '@internal/family-sql/control';
import type { ExecuteRequestLowerer } from '@internal/family-sql/control-adapter';
import { DdlColumn, LiteralColumnDefault } from '@internal/sql-relational-core/ast';
import { col, lit, primaryKey } from '@internal/sql-relational-core/contract-free';
import { describe, expect, it } from 'vitest';
import { columnExistsAst } from '../../src/contract-free/checks';
import {
  AddColumnCall,
  CreateIndexCall,
  CreateTableCall,
  DataTransformCall,
  DropColumnCall,
  DropIndexCall,
  DropTableCall,
  MIGRATION_MODULE,
  RecreateTableCall,
} from '../../src/core/migrations/op-factory-call';
import type {
  SqliteColumnSpec,
  SqliteTableSpec,
} from '../../src/core/migrations/operations/shared';

function stubLowerer(sql: string): ExecuteRequestLowerer {
  return {
    lower: () => Object.freeze({ sql, params: Object.freeze([]) }),
    renderColumnDefault: async () => '',
    lowerToExecuteRequest: async () => Object.freeze({ sql, params: Object.freeze([]) }),
  };
}

function colSpec(overrides: Partial<SqliteColumnSpec> = {}): SqliteColumnSpec {
  return {
    name: 'col',
    typeSql: 'TEXT',
    nullable: true,
    ...overrides,
  };
}

function tableSpec(
  columns: SqliteColumnSpec[],
  overrides: Partial<SqliteTableSpec> = {},
): SqliteTableSpec {
  return {
    columns,
    uniques: [],
    foreignKeys: [],
    ...overrides,
  };
}

describe('CreateTableCall', () => {
  it('produces an additive op with correct id, label, and execute/pre/postcheck shape', async () => {
    const { lowerer, received } = recordingCheckLowerer();
    const call = new CreateTableCall(
      'user',
      [col('id', 'INTEGER', { notNull: true }), col('email', 'TEXT', { notNull: true })],
      [primaryKey(['id'])],
    );
    expect(call.factoryName).toBe('createTable');
    expect(call.operationClass).toBe('additive');
    expect(call.label).toBe('Create table user');

    const op = await call.toOp(lowerer);
    expect(op.id).toBe('table.user');
    expect(op.label).toBe('Create table user');
    expect(received).toHaveLength(3);
    expect(op.precheck).toHaveLength(1);
    expect(op.execute).toHaveLength(1);
    expect(op.postcheck).toEqual([
      {
        description: 'verify table "user" exists',
        expectation: { expects: 'present', object: 'table "user"' },
        sql: 'LOWERED CHECK 3',
        params: ['p3'],
      },
      {
        description: 'verify table "user" has exactly its columns',
        sql: `SELECT (SELECT COUNT(*) FROM pragma_table_info('user')) = 2 AND (SELECT COUNT(*) FROM pragma_table_info('user') WHERE (name, LOWER(type), "notnull", pk) IN (VALUES ('id', 'integer', 1, 1), ('email', 'text', 1, 0))) = 2`,
      },
    ]);
  });

  it('lowers DDL + two typed check ASTs via lowerToExecuteRequest', async () => {
    const { lowerer, received } = recordingCheckLowerer();
    const call = new CreateTableCall('user', [col('id', 'INTEGER PRIMARY KEY AUTOINCREMENT')]);
    await call.toOp(lowerer);
    expect(received).toHaveLength(3);
  });

  it('toOp() throws when no lowerer is provided', async () => {
    const call = new CreateTableCall('user', [col('id', 'INTEGER', { notNull: true })]);
    await expect(call.toOp()).rejects.toThrow('createSqliteMigrationPlanner');
  });

  it('renderTypeScript() emits a this.createTable({...}) expression with col() calls', () => {
    const call = new CreateTableCall('user', [col('id', 'INTEGER', { notNull: true })]);
    const ts = call.renderTypeScript();
    expect(ts).toMatch(/^this\.createTable\(/);
    expect(ts).toContain('col("id", "INTEGER"');
  });

  it('renderTypeScript() writes each column codec, so the file reads its defaults with the codec', () => {
    const call = new CreateTableCall('note', [
      col('at', 'TEXT', {
        notNull: true,
        default: lit('2020-01-01T00:00:00Z'),
        codecRef: { codecId: 'sqlite/datetime@1' },
      }),
    ]);
    expect(call.renderTypeScript()).toBe(
      'this.createTable({ table: "note", columns: [col("at", "TEXT", { notNull: true, default: lit("2020-01-01T00:00:00Z"), codecRef: { codecId: "sqlite/datetime@1" } })] })',
    );
  });

  it('importRequirements() includes col from the migration module', () => {
    const call = new CreateTableCall('user', [col('id', 'INTEGER')]);
    const reqs = call.importRequirements();
    expect(reqs).toContainEqual({
      moduleSpecifier: MIGRATION_MODULE,
      symbol: 'col',
    });
  });
});

describe('DropTableCall', () => {
  it('produces a destructive op with DROP TABLE', async () => {
    const lowerer = stubLowerer('CHECK SQL');
    const call = new DropTableCall('orphan');
    expect(call.factoryName).toBe('dropTable');
    expect(call.operationClass).toBe('destructive');
    expect(call.label).toBe('Drop table "orphan"');

    const op = await call.toOp(lowerer);
    expect(op.id).toBe('dropTable.orphan');
    expect(op.execute[0]?.sql).toBe('DROP TABLE "orphan"');
  });

  it('toOp() throws when no lowerer is provided', async () => {
    const call = new DropTableCall('orphan');
    await expect(call.toOp()).rejects.toThrow('createSqliteMigrationPlanner');
  });

  it('renderTypeScript() emits this.dropTable({...})', () => {
    expect(new DropTableCall('orphan').renderTypeScript()).toBe(
      'this.dropTable({ table: "orphan" })',
    );
  });
});

function recordingCheckLowerer(): { lowerer: ExecuteRequestLowerer; received: unknown[] } {
  const received: unknown[] = [];
  const lowerer: ExecuteRequestLowerer = {
    lower: () => Object.freeze({ sql: 'UNUSED', params: Object.freeze([]) }),
    renderColumnDefault: async () => '',
    lowerToExecuteRequest: async (ast) => {
      received.push(ast);
      return Object.freeze({
        sql: `LOWERED CHECK ${received.length}`,
        params: Object.freeze([`p${received.length}`]),
      });
    },
  };
  return { lowerer, received };
}

describe('AddColumnCall', () => {
  it('produces an additive op with ALTER TABLE ADD COLUMN and lowered typed checks', async () => {
    const { lowerer, received } = recordingCheckLowerer();
    const call = new AddColumnCall(
      'user',
      colSpec({ name: 'bio', typeSql: 'TEXT', nullable: true }),
    );
    expect(call.factoryName).toBe('addColumn');
    expect(call.operationClass).toBe('additive');

    const op = await call.toOp(lowerer);
    expect(op.id).toBe('column.user.bio');
    expect(op.execute[0]?.sql).toContain('ALTER TABLE "user"');
    expect(op.execute[0]?.sql).toContain('ADD COLUMN "bio" TEXT');

    expect(received).toEqual([
      columnExistsAst('user', 'bio').columnAbsent(),
      columnExistsAst('user', 'bio').columnPresent(),
    ]);
    expect(op.precheck).toEqual([
      {
        description: 'ensure column "bio" is missing',
        expectation: { expects: 'absent', object: 'column "bio" on "user"' },
        sql: 'LOWERED CHECK 1',
        params: ['p1'],
      },
    ]);
    expect(op.postcheck).toEqual([
      {
        description: 'verify column "bio" exists',
        expectation: { expects: 'present', object: 'column "bio" on "user"' },
        sql: 'LOWERED CHECK 2',
        params: ['p2'],
      },
      {
        description: 'verify column "bio" on "user" has type TEXT and is optional',
        sql: `SELECT COUNT(*) > 0 FROM pragma_table_info('user') WHERE name = 'bio' AND LOWER(type) = 'text' AND "notnull" = 0`,
      },
    ]);
  });

  it('writes the default clause the adapter renders for the column, and NOT NULL', async () => {
    const rendered: unknown[] = [];
    const lowerer: ExecuteRequestLowerer = {
      ...recordingCheckLowerer().lowerer,
      renderColumnDefault: async (column, table) => {
        rendered.push({ column, table });
        return "DEFAULT 'user'";
      },
    };
    const call = new AddColumnCall(
      'user',
      colSpec({
        name: 'role',
        typeSql: 'TEXT',
        default: { kind: 'literal', value: 'user' },
        codecRef: { codecId: 'sqlite/text@1' },
        nullable: false,
      }),
    );
    const op = await call.toOp(lowerer);
    expect({ rendered, sql: op.execute[0]?.sql }).toEqual({
      rendered: [
        {
          table: 'user',
          column: new DdlColumn({
            name: 'role',
            type: 'TEXT',
            default: new LiteralColumnDefault('user'),
            codecRef: { codecId: 'sqlite/text@1' },
          }),
        },
      ],
      sql: `ALTER TABLE "user" ADD COLUMN "role" TEXT DEFAULT 'user' NOT NULL`,
    });
  });

  it('toOp() throws when no lowerer is provided', async () => {
    const call = new AddColumnCall('user', colSpec({ name: 'bio' }));
    await expect(async () => call.toOp()).rejects.toThrow('createSqliteMigrationPlanner');
  });

  it('renders a default holding both quote kinds as a sql template', () => {
    const call = new AddColumnCall(
      'user',
      colSpec({
        name: 'meta',
        typeSql: 'TEXT',
        default: { kind: 'function', expression: `'{"a": 1}'` },
        nullable: false,
      }),
    );
    expect(call.renderTypeScript()).toBe(
      [
        'this.addColumn({ table: "user", column: {',
        '  name: "meta",',
        '  typeSql: "TEXT",',
        '  default: { kind: "function", expression: sql`\'{"a": 1}\'` },',
        '  nullable: false,',
        '} })',
      ].join('\n'),
    );
    expect(call.importRequirements()).toEqual([
      { moduleSpecifier: MIGRATION_MODULE, symbol: 'sql' },
    ]);
  });

  it('renders a literal default as its JSON value', () => {
    const call = new AddColumnCall(
      'user',
      colSpec({
        name: 'meta',
        typeSql: 'TEXT',
        default: { kind: 'literal', value: { a: 'it\'s "x"' } },
        nullable: false,
      }),
    );
    expect(call.renderTypeScript()).toBe(
      [
        'this.addColumn({ table: "user", column: {',
        '  name: "meta",',
        '  typeSql: "TEXT",',
        '  default: { kind: "literal", value: { a: "it\'s \\"x\\"" } },',
        '  nullable: false,',
        '} })',
      ].join('\n'),
    );
  });
});

describe('a column spec an earlier version wrote', () => {
  const earlier = {
    name: 'added',
    typeSql: 'TEXT',
    defaultSql: "DEFAULT 'new'",
    nullable: false,
  };
  const refusal = (operation: string) =>
    expect.objectContaining({
      code: 'MIGRATION.OPERATION_OPTION_REMOVED',
      message: `\`${operation}\` in migration.ts passes \`defaultSql\`, which this version no longer reads, for column "added" of table "Note"`,
      fix: "Write the column's default as `default: { kind: 'literal', value }` or `default: { kind: 'function', expression }`, with the column's `codecRef`, in place of `defaultSql`, and delete an empty `defaultSql`. Or, if the migration is not applied, delete its package and run `migration plan` again. The upgrade entry `migration-ts-column-defaults` shows the new shape: https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading",
      meta: {
        operation,
        option: 'defaultSql',
        upgradeEntry: 'migration-ts-column-defaults',
      },
    });

  it('is refused by addColumn', async () => {
    await expect(new AddColumnCall('Note', earlier).toOp(stubLowerer('SQL'))).rejects.toThrow(
      refusal('addColumn'),
    );
  });

  it('is refused by recreateTable, even with an empty defaultSql', async () => {
    const emptyDefault = { ...earlier, defaultSql: '' };
    const call = new RecreateTableCall({
      tableName: 'Note',
      contractTable: tableSpec([colSpec({ name: 'id' }), emptyDefault]),
      schemaColumnNames: ['id'],
      indexes: [],
      summary: 'Rebuild Note',
      postchecks: [],
      operationClass: 'widening',
    });
    await expect(call.toOp(stubLowerer('SQL'))).rejects.toThrow(refusal('recreateTable'));
  });
});

describe('DropColumnCall', () => {
  it('produces a destructive op with ALTER TABLE DROP COLUMN and lowered typed checks', async () => {
    const { lowerer, received } = recordingCheckLowerer();
    const call = new DropColumnCall('user', 'old');
    const op = await call.toOp(lowerer);
    expect(op.id).toBe('dropColumn.user.old');
    expect(op.operationClass).toBe('destructive');
    expect(op.execute[0]?.sql).toBe('ALTER TABLE "user" DROP COLUMN "old"');

    expect(received).toEqual([
      columnExistsAst('user', 'old').columnPresent(),
      columnExistsAst('user', 'old').columnAbsent(),
    ]);
    expect(op.precheck).toEqual([
      {
        description: 'ensure column "old" exists on "user"',
        expectation: { expects: 'present', object: 'column "old" on "user"' },
        sql: 'LOWERED CHECK 1',
        params: ['p1'],
      },
    ]);
    expect(op.postcheck).toEqual([
      {
        description: 'verify column "old" is gone from "user"',
        expectation: { expects: 'absent', object: 'column "old" on "user"' },
        sql: 'LOWERED CHECK 2',
        params: ['p2'],
      },
    ]);
  });

  it('toOp() throws when no lowerer is provided', async () => {
    const call = new DropColumnCall('user', 'old');
    await expect(async () => call.toOp()).rejects.toThrow('createSqliteMigrationPlanner');
  });
});

describe('CreateIndexCall', () => {
  it('produces a CREATE INDEX op (same shape regardless of FK-backing origin)', async () => {
    const lowerer = stubLowerer('CHECK SQL');
    const call = new CreateIndexCall('user', 'idx_email', ['email']);
    expect(call.label).toBe('Create index idx_email on user');
    const op = await call.toOp(lowerer);
    expect(op.id).toBe('index.user.idx_email');
    expect(op.execute[0]?.description).toBe('create index "idx_email"');
    expect(op.execute[0]?.sql).toBe('CREATE INDEX "idx_email" ON "user" ("email")');
  });

  it('creates a unique index as unique, checks it is unique and writes the flag in migration.ts', async () => {
    const call = new CreateIndexCall('user', 'idx_email', ['email'], true);
    const op = await call.toOp(stubLowerer('CHECK SQL'));
    expect(op.execute[0]?.sql).toBe('CREATE UNIQUE INDEX "idx_email" ON "user" ("email")');
    expect(op.postcheck.at(-1)?.sql).toContain('"unique" = 1');
    expect(call.renderTypeScript()).toBe(
      'this.createIndex({ table: "user", index: "idx_email", columns: ["email"], unique: true })',
    );
  });

  it('toOp() throws when no lowerer is provided', async () => {
    const call = new CreateIndexCall('user', 'idx_email', ['email']);
    await expect(call.toOp()).rejects.toThrow('createSqliteMigrationPlanner');
  });

  it('renderTypeScript() emits this.createIndex({...})', () => {
    const call = new CreateIndexCall('user', 'idx_email', ['email']);
    expect(call.renderTypeScript()).toBe(
      'this.createIndex({ table: "user", index: "idx_email", columns: ["email"] })',
    );
  });
});

describe('DropIndexCall', () => {
  it('produces a widening DROP INDEX IF EXISTS op, since an index holds no stored data', async () => {
    const lowerer = stubLowerer('CHECK SQL');
    const call = new DropIndexCall('user', 'idx_email');
    const op = await call.toOp(lowerer);
    expect(call.operationClass).toBe('widening');
    expect(op.id).toBe('dropIndex.user.idx_email');
    expect(op.operationClass).toBe('widening');
    expect(op.execute[0]?.sql).toBe('DROP INDEX IF EXISTS "idx_email"');
  });

  it('toOp() throws when no lowerer is provided', async () => {
    const call = new DropIndexCall('user', 'idx_email');
    await expect(call.toOp()).rejects.toThrow('createSqliteMigrationPlanner');
  });

  it('renderTypeScript() emits this.dropIndex({...})', () => {
    const call = new DropIndexCall('user', 'idx_email');
    expect(call.renderTypeScript()).toBe('this.dropIndex({ table: "user", index: "idx_email" })');
  });
});

describe('RecreateTableCall', () => {
  it('produces a single op with the four core execute steps + index recreation', async () => {
    const lowerer = stubLowerer('CHECK SQL');
    const contractSpec = tableSpec(
      [
        colSpec({ name: 'id', typeSql: 'INTEGER', nullable: false }),
        colSpec({ name: 'email', typeSql: 'TEXT', nullable: false }),
      ],
      { primaryKey: { columns: ['id'] } },
    );

    const call = new RecreateTableCall({
      tableName: 'user',
      contractTable: contractSpec,
      schemaColumnNames: ['id', 'email'],
      indexes: [{ name: 'idx_email', columns: ['email'] }],
      summary: 'Recreates table user to apply schema changes: type mismatch on email',
      postchecks: [
        {
          description: 'verify "email" type on "user"',
          sql: "SELECT COUNT(*) > 0 FROM pragma_table_info('user') WHERE name = 'email'",
        },
      ],
      operationClass: 'destructive',
    });

    expect(call.factoryName).toBe('recreateTable');
    const op = await call.toOp(lowerer);
    expect(op.id).toBe('recreateTable.user');
    expect(op.operationClass).toBe('destructive');
    expect(op.summary).toBe('Recreates table user to apply schema changes: type mismatch on email');

    const descriptions = op.execute.map((s) => s.description);
    expect(descriptions[0]).toContain('create new table "_prisma_new_user"');
    expect(descriptions[1]).toContain('copy data');
    expect(descriptions[2]).toContain('drop old table');
    expect(descriptions[3]).toContain('rename');
    expect(descriptions[4]).toContain('idx_email');

    expect(op.postcheck.some((s) => s.description.includes('type'))).toBe(true);
  });

  it('checks the values of a retyped column without a copy expression after the copy, as cast by SQLite', async () => {
    const call = new RecreateTableCall({
      tableName: 'user',
      contractTable: tableSpec([
        colSpec({ name: 'id', typeSql: 'INTEGER', nullable: false }),
        colSpec({ name: 'age', typeSql: 'INTEGER', nullable: true }),
      ]),
      schemaColumnNames: ['id', 'age'],
      indexes: [],
      summary: 'Recreates table user to apply schema changes: type mismatch on age',
      postchecks: [],
      operationClass: 'destructive',
      retypedColumns: ['age'],
    });
    const op = await call.toOp(stubLowerer('CHECK SQL'));
    expect({
      retypedColumns: call.retypedColumns,
      check: op.postcheck.find((step) => step.meta !== undefined),
      copy: op.execute.find((step) => step.description.startsWith('copy data'))?.meta,
      rendered: call.renderTypeScript(),
    }).toEqual({
      retypedColumns: ['age'],
      check: {
        description: 'verify every value of "age" on "user" is stored as INTEGER',
        sql: `SELECT NOT EXISTS (SELECT 1 FROM "user" WHERE typeof("age") NOT IN ('null', 'integer'))`,
        meta: { convertedColumn: { table: 'user', column: 'age', by: 'cast' } },
      },
      copy: undefined,
      rendered: expect.stringContaining('retypedColumns: ["age"]'),
    });
  });

  it('writes each column default the adapter renders, and checks the recreated table carries it', async () => {
    const lowerer: ExecuteRequestLowerer = {
      ...stubLowerer('CHECK SQL'),
      renderColumnDefault: async (column, table) =>
        column.default?.kind === 'literal'
          ? `DEFAULT '${String(column.default.value)}' /* ${table} */`
          : column.default?.kind === 'function'
            ? `DEFAULT (${column.default.expression.text})`
            : '',
    };
    const call = new RecreateTableCall({
      tableName: 'user',
      contractTable: tableSpec([
        colSpec({ name: 'id', typeSql: 'INTEGER', nullable: false }),
        colSpec({
          name: 'role',
          default: { kind: 'literal', value: 'member' },
          codecRef: { codecId: 'sqlite/text@1' },
        }),
        colSpec({ name: 'at', default: { kind: 'function', expression: "datetime('now')" } }),
      ]),
      schemaColumnNames: ['id', 'role', 'at'],
      indexes: [],
      summary: 'Recreates table user',
      postchecks: [
        { description: 'verify "role" default on "user"', columnDefault: 'role' },
        { description: 'verify "at" default on "user"', columnDefault: 'at' },
        { description: 'verify "id" default on "user"', columnDefault: 'id' },
      ],
      operationClass: 'widening',
    });

    const op = await call.toOp(lowerer);
    expect({
      create: op.execute[0]?.sql,
      sourceColumns: op.precheck[2],
      stored: op.postcheck[2],
      defaultChecks: op.postcheck.slice(3),
    }).toEqual({
      create:
        'CREATE TABLE "_prisma_new_user" (\n  "id" INTEGER NOT NULL,\n  "role" TEXT DEFAULT \'member\' /* user */,\n  "at" TEXT DEFAULT (datetime(\'now\'))\n)',
      sourceColumns: {
        description:
          'ensure table "user" has exactly the columns the rebuild copies or leaves out (id, role, at)',
        sql: "SELECT (SELECT COUNT(*) FROM pragma_table_info('user')) = 3 AND (SELECT COUNT(*) FROM pragma_table_info('user') WHERE name IN ('id', 'role', 'at')) = 3",
      },
      stored: {
        description: 'verify "user" is stored as the rebuilt table',
        sql: `SELECT (SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'user') = 'CREATE TABLE "user" (\n  "id" INTEGER NOT NULL,\n  "role" TEXT DEFAULT ''member'' /* user */,\n  "at" TEXT DEFAULT (datetime(''now''))\n)'`,
      },
      defaultChecks: [
        {
          description: 'verify "role" default on "user"',
          sql: "SELECT COUNT(*) > 0 FROM pragma_table_info('user') WHERE name = 'role' AND dflt_value = '''member'' /* user */'",
        },
        {
          description: 'verify "at" default on "user"',
          sql: "SELECT COUNT(*) > 0 FROM pragma_table_info('user') WHERE name = 'at' AND dflt_value = 'datetime(''now'')'",
        },
      ],
    });
  });

  it('skips columns missing from the live schema in the data-copy column list', async () => {
    const lowerer = stubLowerer('CHECK SQL');
    const contractSpec = tableSpec(
      [
        colSpec({ name: 'id', typeSql: 'INTEGER', nullable: false }),
        colSpec({ name: 'old_col', typeSql: 'TEXT', nullable: true }),
        colSpec({ name: 'new_col', typeSql: 'TEXT', nullable: true }),
      ],
      { primaryKey: { columns: ['id'] } },
    );

    const call = new RecreateTableCall({
      tableName: 'user',
      contractTable: contractSpec,
      schemaColumnNames: ['id', 'old_col'],
      indexes: [],
      summary: 'Recreates table user',
      postchecks: [],
      operationClass: 'widening',
    });

    const op = await call.toOp(lowerer);
    const copyStep = op.execute.find((s) => s.description.startsWith('copy data'));
    expect(copyStep?.sql).toContain('"id", "old_col"');
    expect(copyStep?.sql).not.toContain('"new_col"');
  });

  it('toOp() throws when no lowerer is provided', async () => {
    const call = new RecreateTableCall({
      tableName: 'user',
      contractTable: tableSpec([colSpec({ name: 'id', typeSql: 'INTEGER', nullable: false })]),
      schemaColumnNames: ['id'],
      indexes: [],
      summary: 'Recreates table user',
      postchecks: [],
      operationClass: 'widening',
    });
    await expect(call.toOp()).rejects.toThrow('createSqliteMigrationPlanner');
  });

  it('renders a column default as a sql template and its planner-built postcheck SQL as a string', () => {
    const call = new RecreateTableCall({
      tableName: 'user',
      contractTable: tableSpec(
        [
          colSpec({
            name: 'id',
            typeSql: 'INTEGER',
            nullable: false,
            inlineAutoincrementPrimaryKey: true,
          }),
          colSpec({
            name: 'meta',
            typeSql: 'TEXT',
            default: { kind: 'function', expression: `'{"a": 1}'` },
            codecRef: { codecId: 'sqlite/text@1' },
            nullable: false,
          }),
        ],
        { primaryKey: { columns: ['id'] } },
      ),
      schemaColumnNames: ['id', 'meta'],
      indexes: [],
      summary: 'Recreates table user',
      postchecks: [
        {
          description: 'verify "meta" default on "user"',
          sql: `SELECT COUNT(*) > 0 FROM pragma_table_info('user') WHERE "dflt_value" = '1'`,
        },
        { description: 'verify "meta" default', columnDefault: 'meta' },
      ],
      operationClass: 'widening',
    });
    expect(call.renderTypeScript()).toBe(
      [
        'this.recreateTable({',
        '  tableName: "user",',
        '  contractTable: {',
        '  columns: [',
        '  {',
        '  name: "id",',
        '  typeSql: "INTEGER",',
        '  nullable: false,',
        '  inlineAutoincrementPrimaryKey: true,',
        '},',
        '  {',
        '  name: "meta",',
        '  typeSql: "TEXT",',
        '  default: { kind: "function", expression: sql`\'{"a": 1}\'` },',
        '  codecRef: { codecId: "sqlite/text@1" },',
        '  nullable: false,',
        '},',
        '],',
        '  primaryKey: { columns: ["id"] },',
        '  uniques: [],',
        '  foreignKeys: [],',
        '},',
        '  schemaColumnNames: ["id", "meta"],',
        '  indexes: [],',
        '  summary: "Recreates table user",',
        '  postchecks: [',
        '  {',
        '  description: "verify \\"meta\\" default on \\"user\\"",',
        "  sql: `SELECT COUNT(*) > 0 FROM pragma_table_info('user') WHERE \"dflt_value\" = '1'`,",
        '},',
        '  { description: "verify \\"meta\\" default", columnDefault: "meta" },',
        '],',
        '  operationClass: "widening",',
        '})',
      ].join('\n'),
    );
    expect(call.importRequirements()).toEqual([
      { moduleSpecifier: MIGRATION_MODULE, symbol: 'sql' },
    ]);
  });
});

describe('dataTransform factory (user-authored)', () => {
  it('produces a class="data" op with execute step from the run closure', async () => {
    const { dataTransform } = await import('../../src/core/migrations/operations/data-transform');
    const op = dataTransform({
      id: 'data_migration.backfill-user-email',
      label: 'Backfill user.email',
      table: 'user',
      description: 'fill nulls',
      run: () => 'UPDATE "user" SET email = \'\' WHERE email IS NULL',
    });

    expect(op.id).toBe('data_migration.backfill-user-email');
    expect(op.label).toBe('Backfill user.email');
    expect(op.operationClass).toBe('data');
    expect(op.precheck).toEqual([]);
    expect(op.postcheck).toEqual([]);
    expect(op.execute).toEqual([
      { description: 'fill nulls', sql: 'UPDATE "user" SET email = \'\' WHERE email IS NULL' },
    ]);
    expect(op.target.details).toEqual({ objectType: 'table', name: 'user' });
  });
});

describe('DataTransformCall', () => {
  const makeCall = () =>
    new DataTransformCall(
      'data_migration.backfill-user-email',
      'Backfill NULLs in "user"."email" before NOT NULL tightening',
      'user',
      'email',
      'User.email:run',
    );

  it('toOp() rejects with MIGRATION.UNFILLED_PLACEHOLDER (unfilled placeholder)', async () => {
    await expect(makeCall().toOp()).rejects.toThrowError(
      /MIGRATION.UNFILLED_PLACEHOLDER|unfilled/i,
    );
  });

  it('renderTypeScript() emits a dataTransform({...}) call with a placeholder run slot', () => {
    const ts = makeCall().renderTypeScript();
    expect(ts).toContain('dataTransform({');
    expect(ts).toContain('placeholder("User.email:run")');
    expect(ts).toContain('"data_migration.backfill-user-email"');
  });

  it('importRequirements() pulls dataTransform + placeholder from the migration module', () => {
    const reqs = makeCall().importRequirements();
    expect(reqs).toEqual([
      { moduleSpecifier: MIGRATION_MODULE, symbol: 'dataTransform' },
      { moduleSpecifier: MIGRATION_MODULE, symbol: 'placeholder' },
    ]);
  });
});

describe('RecreateTableCall unique indexes', () => {
  it('recreates a unique index as unique and writes the flag in migration.ts', async () => {
    const call = new RecreateTableCall({
      tableName: 'user',
      contractTable: tableSpec(
        [
          colSpec({ name: 'id', typeSql: 'INTEGER', nullable: false }),
          colSpec({ name: 'email', typeSql: 'TEXT', nullable: false }),
        ],
        { primaryKey: { columns: ['id'] } },
      ),
      schemaColumnNames: ['id', 'email'],
      indexes: [{ name: 'idx_email', columns: ['email'], unique: true }],
      summary: 'Recreates table user',
      postchecks: [],
      operationClass: 'destructive',
    });
    const op = await call.toOp(stubLowerer('CHECK SQL'));
    expect(op.execute.map(({ sql }) => sql)).toContain(
      'CREATE UNIQUE INDEX "idx_email" ON "user" ("email")',
    );
    expect(call.renderTypeScript()).toContain('unique: true');
  });
});

describe('trigger checks of a reused-column drop', () => {
  it('checks in place that no trigger names the column, and writes the flag in migration.ts', async () => {
    const call = new DropColumnCall('user', 'old', { checkTriggers: true });
    const op = await call.toOp(stubLowerer('CHECK SQL'));
    expect(op.precheck[1]).toMatchObject({
      description: 'ensure no trigger names column "old" of "user"',
      params: ['user', 'old'],
      meta: { triggersLost: { table: 'user', column: 'old', rebuilt: false } },
    });
    expect(call.renderTypeScript()).toBe(
      'this.dropColumn({ table: "user", column: "old", checkTriggers: true })',
    );
    expect(new DropColumnCall('user', 'old').renderTypeScript()).not.toContain('checkTriggers');
  });

  it('checks before a rebuild that the table has no trigger, and writes the flag in migration.ts', async () => {
    const call = new RecreateTableCall({
      tableName: 'user',
      contractTable: tableSpec([colSpec({ name: 'id', typeSql: 'INTEGER', nullable: false })], {
        primaryKey: { columns: ['id'] },
      }),
      schemaColumnNames: ['id', 'old'],
      indexes: [],
      summary: 'Recreates table user without column old',
      postchecks: [],
      operationClass: 'destructive',
      checkTriggers: { droppedColumn: 'old' },
    });
    const op = await call.toOp(stubLowerer('CHECK SQL'));
    expect(op.precheck.at(-1)).toMatchObject({
      description: 'ensure table "user" has no trigger, which the rebuild would drop',
      params: ['user'],
      meta: { triggersLost: { table: 'user', column: 'old', rebuilt: true } },
    });
    expect(call.renderTypeScript()).toContain('checkTriggers: { droppedColumn: "old" }');
  });
});

describe('RecreateTableCall copy expressions', () => {
  const spec = {
    columns: [
      { name: 'id', typeSql: 'INTEGER', nullable: false },
      { name: 'age', typeSql: 'INTEGER', nullable: false },
    ],
    primaryKey: { columns: ['id'] },
    uniques: [],
    foreignKeys: [],
  };
  const rebuild = (copyExpressions: Record<string, SqlSlot>) =>
    new RecreateTableCall({
      tableName: 'user',
      contractTable: spec,
      schemaColumnNames: ['id', 'age'],
      indexes: [],
      summary: 'Recreates table user',
      postchecks: [],
      operationClass: 'data',
      copyExpressions,
    });

  it('refuses an expression that could end or extend the statement, naming the call', () => {
    expect(() => rebuild({ age: { kind: 'sql', sql: '0; DROP TABLE x' } })).toThrow(
      expect.objectContaining({
        code: 'MIGRATION.SQL_EXPRESSION_INVALID',
        message:
          'recreateTable({ tableName: "user" }): copyExpressions.age "0; DROP TABLE x" holds a semicolon outside a quoted literal, which could end or extend the INSERT … SELECT statement it is written into',
      }),
    );
    expect(
      [
        '"age" -- note',
        '"age" FROM "user"',
        '1 UNION SELECT 2',
        '1 WHERE 1',
        'CAST("age" AS INTEGER), "name"',
      ].map((sql) => {
        try {
          rebuild({ age: { kind: 'sql', sql } });
          return undefined;
        } catch (error) {
          return (error as { code?: string }).code;
        }
      }),
    ).toEqual(Array(5).fill('MIGRATION.SQL_EXPRESSION_INVALID'));
  });

  it('reads copy expressions with SQLite quoting: bracket and backtick quotes, no E strings', () => {
    const refusedFor = (sql: string) => {
      try {
        rebuild({ age: { kind: 'sql', sql } });
        return undefined;
      } catch (error) {
        return (error as { meta?: { refused?: string } }).meta?.refused;
      }
    };
    expect(
      [
        '[odd;name]',
        '`odd;name`',
        `ARRAY[']']`,
        `E'\\'' ; DROP TABLE "User"; --'`,
        `"age" IS DISTINCT FROM 'al'`,
        `"age" IS NOT DISTINCT FROM 'al'`,
      ].map(refusedFor),
    ).toEqual([
      undefined,
      undefined,
      'a quote that is not closed',
      undefined,
      undefined,
      undefined,
    ]);
  });

  it('refuses a copy expression keyed by a name that is no column of the new table', () => {
    expect(() => rebuild({ Age: { kind: 'sql', sql: 'CAST("age" AS INTEGER)' } })).toThrow(
      expect.objectContaining({
        code: 'MIGRATION.COPY_EXPRESSION_COLUMN_UNKNOWN',
        message:
          'recreateTable({ tableName: "user" }): copyExpressions.Age names no column of the new table. Its columns are "id", "age".',
        meta: {
          call: 'recreateTable({ tableName: "user" })',
          key: 'Age',
          columns: ['id', 'age'],
        },
      }),
    );
  });

  it('advises parentheses when a copy expression is refused', () => {
    expect(() => rebuild({ age: { kind: 'sql', sql: '"age" FROM "user"' } })).toThrow(
      expect.objectContaining({
        fix: expect.stringContaining('wrap it in parentheses'),
      }),
    );
  });

  it('accepts a semicolon inside a quoted literal', () => {
    expect(
      rebuild({ age: { kind: 'sql', sql: `coalesce(nullif("age", ';'), 0)` } }).copyExpressions,
    ).toEqual({ age: { kind: 'sql', sql: `coalesce(nullif("age", ';'), 0)` } });
  });

  it('checks the values of each column a copy expression fills, and marks its copy, with no option written', async () => {
    const call = new RecreateTableCall({
      tableName: 'user',
      contractTable: spec,
      schemaColumnNames: ['id', 'age'],
      indexes: [],
      summary: 'Recreates table user',
      postchecks: [],
      operationClass: 'data',
      copyExpressions: { age: { kind: 'sql', sql: 'trim("age")' } },
    });
    const op = await call.toOp(stubLowerer('SQL'));
    expect({
      check: op.postcheck.find((step) => step.meta !== undefined),
      copy: op.execute.find((step) => step.description.startsWith('copy data'))?.meta,
    }).toEqual({
      check: {
        description: 'verify every value of "age" on "user" is stored as INTEGER',
        sql: `SELECT NOT EXISTS (SELECT 1 FROM "user" WHERE typeof("age") NOT IN ('null', 'integer'))`,
        meta: { convertedColumn: { table: 'user', column: 'age', by: 'conversion' } },
      },
      copy: { conversionCopy: { table: 'user', expressions: { age: 'trim("age")' } } },
    });
  });

  it('checks a retyped column with a copy expression as a conversion', async () => {
    const call = new RecreateTableCall({
      tableName: 'user',
      contractTable: spec,
      schemaColumnNames: ['id', 'age'],
      indexes: [],
      summary: 'Recreates table user',
      postchecks: [],
      operationClass: 'data',
      copyExpressions: { age: { kind: 'sql', sql: 'trim("age")' } },
      retypedColumns: ['age'],
    });
    const op = await call.toOp(stubLowerer('SQL'));
    expect(op.postcheck.filter((step) => step.meta !== undefined).map((step) => step.meta)).toEqual(
      [{ convertedColumn: { table: 'user', column: 'age', by: 'conversion' } }],
    );
  });

  it('copies a temporary value into a new column with no type-change check and no conversion mark, and renders it', async () => {
    const call = new RecreateTableCall({
      tableName: 'user',
      contractTable: spec,
      schemaColumnNames: ['id'],
      indexes: [],
      summary: 'Recreates table user',
      postchecks: [],
      operationClass: 'additive',
      temporaryValues: { age: { kind: 'sql', sql: '0' } },
    });
    const op = await call.toOp(stubLowerer('SQL'));
    const copy = op.execute.find((step) => step.description.startsWith('copy data'));
    expect({
      sql: copy?.sql,
      marked: [...op.postcheck, ...op.execute].filter((step) => step.meta !== undefined),
      rendered: call.renderTypeScript(),
    }).toEqual({
      sql: 'INSERT INTO "_prisma_new_user" ("id", "age") SELECT "id", 0 FROM "user"',
      marked: [],
      rendered: expect.stringContaining('temporaryValues: { "age": sql`0` }'),
    });
  });

  it('refuses a temporary value for a column the old table already has, which would overwrite its values', () => {
    expect(
      () =>
        new RecreateTableCall({
          tableName: 'user',
          contractTable: spec,
          schemaColumnNames: ['id', 'age'],
          indexes: [],
          summary: 'Recreates table user',
          postchecks: [],
          operationClass: 'additive',
          temporaryValues: { age: { kind: 'sql', sql: '0' } },
        }),
    ).toThrow(
      expect.objectContaining({
        code: 'MIGRATION.TEMPORARY_VALUE_INVALID',
        meta: expect.objectContaining({ column: 'age', reason: 'existingColumn' }),
      }),
    );
  });

  it('refuses a column named in both copyExpressions and temporaryValues', () => {
    expect(
      () =>
        new RecreateTableCall({
          tableName: 'user',
          contractTable: spec,
          schemaColumnNames: ['id'],
          indexes: [],
          summary: 'Recreates table user',
          postchecks: [],
          operationClass: 'additive',
          copyExpressions: { age: { kind: 'sql', sql: '1' } },
          temporaryValues: { age: { kind: 'sql', sql: '0' } },
        }),
    ).toThrow(
      expect.objectContaining({
        code: 'MIGRATION.TEMPORARY_VALUE_INVALID',
        meta: expect.objectContaining({ column: 'age', reason: 'alsoConverted' }),
      }),
    );
  });

  it('refuses a temporary value for a name that is not a column of the new table', () => {
    expect(
      () =>
        new RecreateTableCall({
          tableName: 'user',
          contractTable: spec,
          schemaColumnNames: ['id'],
          indexes: [],
          summary: 'Recreates table user',
          postchecks: [],
          operationClass: 'additive',
          temporaryValues: { years: { kind: 'sql', sql: '0' } },
        }),
    ).toThrow(expect.objectContaining({ code: 'MIGRATION.COPY_EXPRESSION_COLUMN_UNKNOWN' }));
  });

  it('refuses a retyped column that is not a column of the new table', () => {
    expect(
      () =>
        new RecreateTableCall({
          tableName: 'user',
          contractTable: spec,
          schemaColumnNames: ['id', 'age'],
          indexes: [],
          summary: 'Recreates table user',
          postchecks: [],
          operationClass: 'destructive',
          retypedColumns: ['years'],
        }),
    ).toThrow(expect.objectContaining({ code: 'MIGRATION.COPY_EXPRESSION_COLUMN_UNKNOWN' }));
  });

  it('is an unfilled placeholder while a slot is unfilled, and imports placeholder', async () => {
    const call = rebuild({ age: { kind: 'placeholder', slot: 'User.age:convert' } });
    await expect(call.toOp(stubLowerer('SQL'))).rejects.toMatchObject({
      code: 'MIGRATION.UNFILLED_PLACEHOLDER',
    });
    expect(call.renderTypeScript()).toContain(
      'copyExpressions: { "age": placeholder("User.age:convert") }',
    );
    expect(call.importRequirements()).toEqual([expect.objectContaining({ symbol: 'placeholder' })]);
  });
});
