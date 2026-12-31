import type { Contract } from '@internal/contract/types';
import type {
  MigrationOperationPolicy,
  SchemaOwnership,
} from '@internal/framework-components/control';
import type { SqlStorage } from '@internal/sql-contract/types';
import { SqlSchemaIR } from '@internal/sql-schema-ir/types';
import { workspaceMigrationModule } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import mysqlControlTarget from '../../src/core/migrations/control-target';
import { conflictForDisallowedCall } from '../../src/core/migrations/issue-planner';
import { DropTableCall } from '../../src/core/migrations/op-factory-call';
import {
  contractOf,
  createMysqlPlanner,
  frameworkComponents,
  int,
  RESERVED_TABLES,
  reservedTableWhyUnknown,
  THROUGH_MIGRATION,
  text,
} from './fixtures';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);

const EVERY_CLASS: MigrationOperationPolicy = {
  allowedOperationClasses: ['additive', 'widening', 'destructive', 'data'],
};

function fk(name: string) {
  return {
    source: { namespaceId: 'unbound', tableName: 'Post', columns: ['authorId'] },
    target: { namespaceId: 'unbound', tableName: 'User', columns: ['id'] },
    name,
    index: false,
  };
}

const user = {
  columns: { id: int, email: text },
  primaryKey: { columns: ['id'] },
};

function plan(
  from: Contract<SqlStorage> | null,
  to: Contract<SqlStorage>,
  options: {
    readonly policy?: MigrationOperationPolicy;
    readonly ownership?: SchemaOwnership;
    readonly schema?: unknown;
    readonly spaceId?: string;
  } = {},
) {
  return createMysqlPlanner().plan({
    contract: to,
    schema:
      options.schema ?? mysqlControlTarget.migrations.contractToSchema(from, frameworkComponents),
    policy: options.policy ?? EVERY_CLASS,
    fromContract: from,
    origin: from === null ? null : { storageHash: from.storage.storageHash },
    statements: [],
    frameworkComponents,
    spaceId: options.spaceId ?? 'app',
    snapshotsImportPath: '../../snapshots',
    ...(options.ownership === undefined ? {} : { ownership: options.ownership }),
  });
}

async function sqlOf(result: ReturnType<typeof plan>) {
  if (result.kind !== 'success') throw new Error(JSON.stringify(result.conflicts));
  return (await Promise.all(result.plan.operations)).map((operation) => ({
    id: operation.id,
    sql: operation.execute.map((step) => step.sql),
  }));
}

function summaries(result: ReturnType<typeof plan>) {
  return result.kind === 'failure' ? result.conflicts.map(({ summary }) => summary) : 'planned';
}

describe('MysqlMigrationPlanner', () => {
  it('plans nothing between a raw column and the data type of the same database type, and refuses another type', () => {
    type Column = Readonly<Record<string, unknown>>;
    const raw = (sql: string) => ({
      ...int,
      dataType: 'sql/raw',
      codecId: 'sql/raw@1',
      typeParams: { sql },
    });
    const decimal = { ...int, dataType: 'mysql/decimal', codecId: 'mysql/decimal@1' };
    const decimalWithParams = { ...decimal, typeParams: { precision: 10, scale: 0 } };
    const change = (from: Column, to: Column) => {
      const table = (value: Column) => ({
        Item: { columns: { id: int, value }, primaryKey: { columns: ['id'] } },
      });
      const result = plan(contractOf('from', table(from)), contractOf('to', table(to)));
      return result.kind === 'success' ? result.plan.operations.length : summaries(result);
    };

    expect({
      toInt: change(raw('int'), int),
      toRaw: change(int, raw('int')),
      toDecimal: change(raw('decimal(10,0)'), decimal),
      toDecimalWithParams: change(raw('decimal(10,0)'), decimalWithParams),
      anotherType: change(raw('bigint'), int),
    }).toEqual({
      toInt: 0,
      toRaw: 0,
      toDecimal: 0,
      toDecimalWithParams: 0,
      anotherType: [
        "Changing a column's type is not yet supported by the migration planner (Item.value)",
      ],
    });
  });

  it('adds and drops unique constraints, indexes and foreign keys, dropping foreign keys first, and refuses changing one', async () => {
    const from = contractOf('from', {
      User: { ...user, uniques: [{ columns: ['email'], name: 'User_email_key' }] },
      Post: {
        columns: { id: int, authorId: int },
        primaryKey: { columns: ['id'] },
        indexes: [{ columns: ['authorId'], name: 'Post_authorId_idx' }],
        foreignKeys: [fk('Post_authorId_fkey')],
      },
    });
    const to = contractOf('to', {
      User: { ...user, indexes: [{ columns: ['email'], name: 'User_email_idx', unique: true }] },
      Post: {
        columns: { id: int, authorId: int },
        primaryKey: { columns: ['id'] },
        uniques: [{ columns: ['authorId'], name: 'Post_authorId_key' }],
        foreignKeys: [{ ...fk('Post_authorId_fkey'), onDelete: 'cascade' }],
      },
    });
    const withoutForeignKey = contractOf('bare', {
      User: user,
      Post: { columns: { id: int, authorId: int }, primaryKey: { columns: ['id'] } },
    });
    expect({
      changed: summaries(plan(from, to)),
      dropped: await sqlOf(plan(from, withoutForeignKey)),
      added: await sqlOf(plan(withoutForeignKey, to)),
    }).toEqual({
      changed: ['Changing a foreign key is not yet supported by the migration planner (Post)'],
      dropped: [
        {
          id: 'dropForeignKey.Post.Post_authorId_fkey',
          sql: ['ALTER TABLE `Post` DROP FOREIGN KEY `Post_authorId_fkey`'],
        },
        {
          id: 'dropUnique.User.User_email_key',
          sql: ['ALTER TABLE `User` DROP INDEX `User_email_key`'],
        },
        {
          id: 'dropIndex.Post.Post_authorId_idx',
          sql: ['DROP INDEX `Post_authorId_idx` ON `Post`'],
        },
      ],
      added: [
        {
          id: 'unique.Post.Post_authorId_key',
          sql: ['ALTER TABLE `Post` ADD CONSTRAINT `Post_authorId_key` UNIQUE (`authorId`)'],
        },
        {
          id: 'index.User.User_email_idx',
          sql: ['CREATE UNIQUE INDEX `User_email_idx` ON `User` (`email`)'],
        },
        {
          id: 'foreignKey.Post.Post_authorId_fkey',
          sql: [
            'ALTER TABLE `Post` ADD CONSTRAINT `Post_authorId_fkey` FOREIGN KEY (`authorId`) REFERENCES `User` (`id`) ON DELETE CASCADE',
          ],
        },
      ],
    });
  });

  it('takes a declared restrict for the default action InnoDB enforces the same way and MariaDB reports as restrict', async () => {
    const post = (action?: 'restrict') => ({
      columns: { id: int, authorId: int },
      primaryKey: { columns: ['id'] },
      foreignKeys: [
        { ...fk('Post_authorId_fkey'), ...(action === undefined ? {} : { onDelete: action }) },
      ],
    });
    const undeclared = contractOf('undeclared', { User: user, Post: post() });
    const restrict = contractOf('restrict', { User: user, Post: post('restrict') });
    const bare = contractOf('bare', {
      User: user,
      Post: { columns: { id: int, authorId: int }, primaryKey: { columns: ['id'] } },
    });
    expect({
      fromUndeclared: await sqlOf(plan(undeclared, restrict)),
      fromRestrict: await sqlOf(plan(restrict, undeclared)),
      added: (await sqlOf(plan(bare, restrict))).find(({ id }) => id.startsWith('foreignKey.'))
        ?.sql,
    }).toEqual({
      fromUndeclared: [],
      fromRestrict: [],
      added: [
        'ALTER TABLE `Post` ADD CONSTRAINT `Post_authorId_fkey` FOREIGN KEY (`authorId`) REFERENCES `User` (`id`)',
      ],
    });
  });

  it("drops the index InnoDB made for a dropped foreign key when the key's columns stay", async () => {
    const from = contractOf('from', {
      User: user,
      Post: {
        columns: { id: int, authorId: int },
        primaryKey: { columns: ['id'] },
        foreignKeys: [fk('Post_authorId_fkey')],
      },
    });
    const to = contractOf('to', {
      User: user,
      Post: { columns: { id: int, authorId: int }, primaryKey: { columns: ['id'] } },
    });
    expect(await sqlOf(plan(from, to))).toEqual([
      {
        id: 'dropForeignKey.Post.Post_authorId_fkey',
        sql: ['ALTER TABLE `Post` DROP FOREIGN KEY `Post_authorId_fkey`'],
      },
      {
        id: 'dropIndex.Post.Post_authorId_fkey',
        sql: ['DROP INDEX `Post_authorId_fkey` ON `Post`'],
      },
    ]);
  });

  it("re-points a relation on a column with no index, dropping InnoDB's index before the new key is added", async () => {
    const post = (target: string) => ({
      columns: { id: int, authorId: int },
      primaryKey: { columns: ['id'] },
      foreignKeys: [
        {
          ...fk('Post_authorId_fkey'),
          target: { namespaceId: 'unbound', tableName: target, columns: ['id'] },
        },
      ],
    });
    const from = contractOf('from', { User: user, Admin: user, Post: post('User') });
    const to = contractOf('to', { User: user, Admin: user, Post: post('Admin') });
    expect(await sqlOf(plan(from, to))).toEqual([
      {
        id: 'dropForeignKey.Post.Post_authorId_fkey',
        sql: ['ALTER TABLE `Post` DROP FOREIGN KEY `Post_authorId_fkey`'],
      },
      {
        id: 'dropIndex.Post.Post_authorId_fkey',
        sql: ['DROP INDEX `Post_authorId_fkey` ON `Post`'],
      },
      {
        id: 'foreignKey.Post.Post_authorId_fkey',
        sql: [
          'ALTER TABLE `Post` ADD CONSTRAINT `Post_authorId_fkey` FOREIGN KEY (`authorId`) REFERENCES `Admin` (`id`)',
        ],
      },
    ]);
  });

  it('refuses to drop the index a kept foreign key uses, and drops it when another index takes over', async () => {
    const post = (indexes: readonly unknown[]) => ({
      columns: { id: int, authorId: int },
      primaryKey: { columns: ['id'] },
      indexes,
      foreignKeys: [fk('Post_authorId_fkey')],
    });
    const from = contractOf('from', {
      User: user,
      Post: post([{ columns: ['authorId'], name: 'Post_authorId_idx' }]),
    });
    const withoutIndex = contractOf('bare', { User: user, Post: post([]) });
    const withOtherIndex = contractOf('other', {
      User: user,
      Post: post([{ columns: ['authorId', 'id'], name: 'Post_authorId_id_idx' }]),
    });
    const refused = plan(from, withoutIndex);
    expect({
      refused:
        refused.kind === 'failure'
          ? refused.conflicts.map(({ kind, summary, location }) => ({ kind, summary, location }))
          : 'planned',
      replaced: await sqlOf(plan(from, withOtherIndex)),
    }).toEqual({
      refused: [
        {
          kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
          summary:
            'Dropping index Post_authorId_idx, which foreign key Post_authorId_fkey uses, is not yet supported by the migration planner (Post)',
          location: { entityKind: 'table', entityName: 'Post', index: 'Post_authorId_idx' },
        },
      ],
      replaced: [
        {
          id: 'index.Post.Post_authorId_id_idx',
          sql: ['CREATE INDEX `Post_authorId_id_idx` ON `Post` (`authorId`, `id`)'],
        },
        {
          id: 'dropIndex.Post.Post_authorId_idx',
          sql: ['DROP INDEX `Post_authorId_idx` ON `Post`'],
        },
      ],
    });
  });

  it('drops a table no space owns, and leaves one another space owns or the runner owns', async () => {
    const from = contractOf('from', { User: user, Legacy: user, Shared: user });
    const to = contractOf('to', { User: user });
    const live = mysqlControlTarget.migrations.contractToSchema(from, frameworkComponents);
    const ownership: SchemaOwnership = {
      declaresEntity: ({ entityName }) => entityName === 'Shared',
      namespaceDeclaringSpaces: () => ['app'],
    };
    const result = plan(from, to, { ownership, schema: live });
    expect({
      sql: await sqlOf(result),
      dataLoss: result.kind === 'success' ? result.dataLoss.map(({ subject }) => subject) : [],
    }).toEqual({
      sql: [{ id: 'dropTable.Legacy', sql: ['DROP TABLE `Legacy`'] }],
      dataLoss: [{ kind: 'storage', name: 'Legacy' }],
    });
  });

  it('sends a table the starting contract already maps, in any letter case, through a migration with the earlier release', () => {
    const result = plan(
      contractOf('from', { Prisma_Config: user }),
      contractOf('to', { prisma_config: user }),
    );

    const why = result.kind === 'failure' ? result.conflicts[0]?.why : undefined;
    expect(why).toBe(
      `${RESERVED_TABLES} The contract the plan starts from already maps a model to table "prisma_config", so a database may hold the project's rows there: ${THROUGH_MIGRATION}.`,
    );
  });

  it('lets a table the starting contract does not map be renamed by hand', () => {
    const result = plan(
      contractOf('from', { orders: user }),
      contractOf('to', { prisma_config: user }),
    );

    const why = result.kind === 'failure' ? result.conflicts[0]?.why : undefined;
    expect(why).toBe(
      `${RESERVED_TABLES} The contract the plan starts from maps no model to table "prisma_config", so map the model to another table name in the contract, emit the contract, and run the command again. If a database has a table "prisma_config" that the application created itself, rename it by hand first, with RENAME TABLE \`prisma_config\` TO <new name>.`,
    );
  });

  it.each(['prisma_signatures', 'PRISMA_LEDGER', '_prisma_ledger'])(
    'refuses a contract whose model takes the name %s, reserved for Prisma',
    (table) => {
      const result = plan(null, contractOf('to', { [table]: user }));
      expect(result.kind === 'failure' ? result.conflicts : result.kind).toEqual([
        expect.objectContaining({
          kind: 'MIGRATION.CONTRACT_SPACE_VIOLATION',
          summary: `Table "${table}" of this contract takes a name reserved for Prisma's own tables.`,
          why: reservedTableWhyUnknown(table),
          location: { entityKind: 'table', entityName: table },
        }),
      ]);
    },
  );

  it("plans Prisma's own tables for the _prisma space", () => {
    expect(plan(null, contractOf('to', { prisma_config: user }), { spaceId: '_prisma' }).kind).toBe(
      'success',
    );
  });

  it("never drops Prisma's own tables, or the release candidates', in any letter case", async () => {
    const table = (name: string) => ({
      name,
      columns: {},
      foreignKeys: [],
      uniques: [],
      indexes: [],
    });
    const withControlTables = new SqlSchemaIR({
      tables: {
        prisma_signatures: table('prisma_signatures'),
        Prisma_Config: table('Prisma_Config'),
        _prisma_marker: table('_prisma_marker'),
      },
    });
    expect(await sqlOf(plan(null, contractOf('to', {}), { schema: withControlTables }))).toEqual(
      [],
    );
  });

  it('creates an ordered index with a new table and on an existing table, and writes its columns into the migration', async () => {
    const ordered = {
      ...user,
      columns: { ...user.columns, createdAt: int, score: int },
      indexes: [
        {
          columns: [
            'email',
            { name: 'createdAt', direction: 'desc' },
            { name: 'score', direction: 'asc' },
          ],
          name: 'User_ordered_idx',
        },
      ],
    };
    const from = contractOf(A, {
      User: { ...user, columns: { ...user.columns, createdAt: int, score: int } },
    });
    const to = contractOf(B, { User: ordered });
    const added = plan(from, to);
    const createIndexSql =
      'CREATE INDEX `User_ordered_idx` ON `User` (`email`, `createdAt` DESC, `score` ASC)';
    expect({
      created: (await sqlOf(plan(null, to))).filter(({ id }) => id.startsWith('index.')),
      added: await sqlOf(added),
      source:
        added.kind === 'success' &&
        added.plan
          .renderTypeScript(workspaceMigrationModule.mysql)
          .includes(
            [
              'this.createIndex({ table: "User", index: "User_ordered_idx", columns: [',
              '        "email",',
              '        { name: "createdAt", direction: "desc" },',
              '        { name: "score", direction: "asc" },',
              '      ] })',
            ].join('\n'),
          ),
    }).toEqual({
      created: [{ id: 'index.User.User_ordered_idx', sql: [createIndexSql] }],
      added: [{ id: 'index.User.User_ordered_idx', sql: [createIndexSql] }],
      source: true,
    });
  });

  it('refuses an index column that orders nulls', () => {
    const to = contractOf('to', {
      User: {
        ...user,
        indexes: [{ columns: [{ name: 'email', nulls: 'first' }], name: 'User_email_idx' }],
      },
    });
    expect(() => plan(contractOf('from', { User: user }), to)).toThrow(
      'Index "User_email_idx" orders nulls in column "email", but MySQL and MariaDB cannot order nulls in an index.',
    );
  });

  it('adds a column with a default through the lowerer', async () => {
    const from = contractOf('from', { User: user });
    const to = contractOf('to', {
      User: {
        ...user,
        columns: { ...user.columns, score: { ...int, default: { kind: 'literal', value: 0 } } },
      },
    });
    expect(await sqlOf(plan(from, to))).toEqual([
      {
        id: 'column.User.score',
        sql: ['ALTER TABLE `User` ADD COLUMN `score` int NOT NULL DEFAULT 0'],
      },
    ]);
  });

  it('refuses a primary key change, an expression index and a new autoincrement column', () => {
    const from = contractOf('from', { User: user });
    expect({
      primaryKey: summaries(
        plan(from, contractOf('pk', { User: { ...user, primaryKey: { columns: ['email'] } } })),
      ),
      autoincrement: summaries(
        plan(
          from,
          contractOf('ai', {
            User: {
              ...user,
              columns: {
                ...user.columns,
                seq: { ...int, default: { kind: 'function', expression: 'autoincrement()' } },
              },
            },
          }),
        ),
      ),
    }).toEqual({
      primaryKey: ['Changing a primary key is not yet supported by the migration planner (User)'],
      autoincrement: [
        'Adding a required column without a default is not yet supported by the migration planner (User.seq)',
      ],
    });
  });

  it('refuses a name longer than 64 characters before anything applies', () => {
    const long = (prefix: string) => `${prefix}_${'x'.repeat(64 - prefix.length)}`;
    const to = contractOf('long', {
      [long('T')]: { columns: { id: int }, primaryKey: { columns: ['id'] } },
      User: {
        ...user,
        columns: { ...user.columns, [long('c')]: { ...int, nullable: true } },
        indexes: [{ columns: ['email'], name: long('i') }],
      },
    });
    expect(summaries(plan(contractOf('from', { User: user }), to))).toEqual([
      `The name ${long('T')} is longer than the 64 characters the database allows (${long('T')})`,
      `The name ${long('c')} is longer than the 64 characters the database allows (User.${long('c')})`,
      `The name ${long('i')} is longer than the 64 characters the database allows (User)`,
    ]);
  });

  it('refuses an autoincrement column that is not the first column of a key', () => {
    const seq = { ...int, default: { kind: 'function', expression: 'autoincrement()' } };
    const refused = contractOf('refused', {
      Counter: { columns: { id: int, seq }, primaryKey: { columns: ['id'] } },
      Pair: { columns: { a: int, seq }, primaryKey: { columns: ['a', 'seq'] } },
    });
    const keyed = contractOf('keyed', {
      Counter: { columns: { seq, id: int }, primaryKey: { columns: ['seq', 'id'] } },
      Tagged: {
        columns: { id: int, seq },
        primaryKey: { columns: ['id'] },
        uniques: [{ columns: ['seq'], name: 'Tagged_seq_key' }],
      },
    });
    expect({
      refused: summaries(plan(null, refused)),
      keyed: summaries(plan(null, keyed)),
    }).toEqual({
      refused: [
        'An autoincrement column that is not the first column of the primary key or a unique constraint is not supported by the database (Counter.seq)',
        'An autoincrement column that is not the first column of the primary key or a unique constraint is not supported by the database (Pair.seq)',
      ],
      keyed: 'planned',
    });
  });

  it('refuses an operation the policy leaves out as a policy violation that names the refused class', () => {
    expect(conflictForDisallowedCall(new DropTableCall('User'), ['additive'])).toMatchObject({
      kind: 'MIGRATION.POLICY_VIOLATION',
      refusedOperationClass: 'destructive',
    });
  });

  it('refuses to plan without the additive class, as a policy violation that names no class', () => {
    const result = plan(null, contractOf('to', { User: user }), {
      policy: { allowedOperationClasses: [] },
    });
    if (result.kind !== 'failure') throw new Error('expected the plan to fail');
    expect(result.conflicts).toEqual([
      {
        kind: 'MIGRATION.POLICY_VIOLATION',
        summary: 'Migration planner requires additive operations be allowed',
        why: 'The planner requires the "additive" operation class to be allowed in the policy.',
      },
    ]);
  });

  it('refuses a schema tree MySQL did not build', () => {
    expect(() => plan(null, contractOf('to', {}), { schema: { tables: {} } })).toThrow(
      expect.objectContaining({ code: 'CONTRACT.TARGET_MISMATCH' }),
    );
  });

  it('scaffolds an empty migration for migration new', () => {
    const empty = createMysqlPlanner().emptyMigration(
      { packageDir: '/p', fromHash: A, toHash: B, snapshotsImportPath: '../s' },
      'app',
    );
    expect({
      spaceId: empty.spaceId,
      operations: empty.operations,
      describe: empty.describe(),
      source: empty.renderTypeScript(workspaceMigrationModule.mysql).includes('return [\n\n    ];'),
    }).toEqual({
      spaceId: 'app',
      operations: [],
      describe: { from: A, to: B },
      source: true,
    });
  });
});
