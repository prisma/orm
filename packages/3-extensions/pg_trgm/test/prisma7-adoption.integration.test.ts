/**
 * A database a Prisma 7 project made, with a trigram index declared through `ops:`, moved to Prisma 8's own schema as the "Prisma 7 projects" section of the README describes. The `prisma` commands run in process.
 */

import { prisma7Schema } from '@internal/postgres/config';
import { postgres18, postgresDriver } from '@internal/postgres/contract-builder';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createProject } from './helpers/project';

const prisma7Index = '  @@index([title(ops: raw("gin_trgm_ops"))], type: Gin)\n';

const prisma7SchemaText = `
generator client {
  provider        = "prisma-client"
  previewFeatures = ["postgresqlExtensions"]
}

datasource db {
  provider   = "postgresql"
  extensions = [pg_trgm]
}

model Post {
  id    Int    @id
  title String

${prisma7Index}}
`;

describe('adopting a Prisma 7 database with a trigram index', {
  concurrent: false,
  timeout: timeouts.spinUpPpgDev,
}, () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let project: Awaited<ReturnType<typeof createProject>>;

  beforeEach(async () => {
    database = await createDevDatabase();
    await sql('CREATE EXTENSION pg_trgm');
    await sql(
      'CREATE TABLE "Post" ("id" INTEGER NOT NULL, "title" TEXT NOT NULL, CONSTRAINT "Post_pkey" PRIMARY KEY ("id"))',
    );
    await sql(`INSERT INTO "Post" SELECT n, 'post ' || n FROM generate_series(1, 50) AS n`);
    await sql('CREATE INDEX "Post_title_idx" ON "Post" USING gin ("title" gin_trgm_ops)');
    project = await createProject(database.connectionString);
    project.useContract(
      prisma7Schema('./schema.prisma', {
        requiredCapabilities: [...postgres18, ...postgresDriver],
      }),
    );
  }, timeouts.spinUpPpgDev);

  afterEach(async () => {
    await project?.remove();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  async function sql<Row extends object>(text: string): Promise<readonly Row[]> {
    return withClient(
      database.connectionString,
      async (client) => (await client.query<Row>(text)).rows,
    );
  }

  async function migrateNewDatabase() {
    const empty = await createDevDatabase();
    try {
      return await project.run('db', 'migrate', '--db', empty.connectionString);
    } finally {
      await empty.close();
    }
  }

  const relations = () =>
    sql<{ oid: number; relfilenode: number }>(
      `SELECT oid::int, relfilenode::int FROM pg_class WHERE relname ILIKE 'post%' ORDER BY oid`,
    );

  it('signs the database with ops: in the schema, and a new database gets the same index', async () => {
    await project.write('schema.prisma', prisma7SchemaText);
    await project.runOk('contract', 'emit');
    await project.runOk('db', 'sign');
    await project.runOk('db', 'verify', '--strict');
    const plan = await project.runOk('migration', 'plan', '--name', 'baseline');

    expect(plan).toContain('("title" "gin_trgm_ops")');
    expect(await migrateNewDatabase()).toMatchObject({ exitCode: 0 });
  });

  it('is refused by db sign when the database has another operator class', async () => {
    await sql('DROP INDEX "Post_title_idx"');
    await sql('CREATE INDEX "Post_title_idx" ON "Post" USING gist ("title" gist_trgm_ops)');
    await project.write(
      'schema.prisma',
      prisma7SchemaText.replace('gin_trgm_ops', 'gist_text_ops').replace('type: Gin', 'type: Gist'),
    );
    await project.runOk('contract', 'emit');
    const signed = await project.run('db', 'sign');

    expect(signed.exitCode).not.toBe(0);
    expect(signed.output).toContain('"gist_text_ops"');
    expect(signed.output).toContain('"gist_trgm_ops"');
  });

  it("moves to Prisma 8's own schema through migrations, and the renamed index is not rebuilt", async () => {
    await project.write('schema.prisma', prisma7SchemaText);
    await project.runOk('contract', 'emit');
    await project.runOk('db', 'sign');
    await project.runOk('migration', 'plan', '--name', 'baseline');
    await project.runOk('db', 'migrate');
    const refused = await project.run('contract', 'print', '--output', 'contract.prisma');

    await project.write('schema.prisma', prisma7SchemaText.replace(prisma7Index, ''));
    await project.runOk('contract', 'print', '--output', 'contract.prisma');
    const printed = await project.read('contract.prisma');
    const withIndex = printed.replace(
      /(model Post \{[^}]*)\}/,
      '$1\n  @@index(expression: sql`"title" gin_trgm_ops`, type: "gin", name: "post_title_trgm")\n}',
    );
    expect(withIndex).not.toBe(printed);
    await project.write('contract.prisma', withIndex);
    project.useContract('./contract.prisma');
    await project.runOk('contract', 'emit');
    const plan = await project.runOk('migration', 'plan', '--name', 'title-index');
    const name = plan.match(/post_title_trgm_[0-9a-f]{8}/)?.[0];
    await sql(`ALTER INDEX "Post_title_idx" RENAME TO "${name}"`);
    const before = await relations();
    await project.runOk('db', 'migrate');
    await project.runOk('db', 'verify', '--strict');

    expect({ refused, plan }).toEqual({
      refused: {
        exitCode: expect.not.toBeOneOf([0]),
        output: expect.stringContaining('"Post_title_idx" on "public"."Post"'),
      },
      plan: expect.stringContaining('Planned 2 operation(s)'),
    });
    expect(await relations()).toEqual(before);
    expect(await sql('SELECT count(*)::int AS rows FROM "Post"')).toEqual([{ rows: 50 }]);
    expect(await migrateNewDatabase()).toMatchObject({ exitCode: 0 });
  });

  it('is refused by db migrate when the renamed index has another type than the contract', async () => {
    await project.write('schema.prisma', prisma7SchemaText.replace(prisma7Index, ''));
    await project.runOk('contract', 'emit');
    await project.runOk('db', 'sign');
    await project.runOk('migration', 'plan', '--name', 'baseline');
    await project.runOk('contract', 'print', '--output', 'contract.prisma');
    const printed = await project.read('contract.prisma');
    await project.write(
      'contract.prisma',
      printed.replace(
        /(model Post \{[^}]*)\}/,
        '$1\n  @@index(expression: sql`"title" gist_trgm_ops`, type: "gist", name: "post_title_trgm")\n}',
      ),
    );
    project.useContract('./contract.prisma');
    await project.runOk('contract', 'emit');
    const plan = await project.runOk('migration', 'plan', '--name', 'title-index');
    const name = plan.match(/post_title_trgm_[0-9a-f]{8}/)?.[0];
    await sql(`ALTER INDEX "Post_title_idx" RENAME TO "${name}"`);
    const before = await relations();

    expect(await project.run('db', 'migrate')).toEqual({
      exitCode: 2,
      output: expect.stringContaining('MIGRATION.PRECHECK_FAILED'),
    });
    expect(await relations()).toEqual(before);
  });

  it('plans a baseline that cannot build a new database when only ops: is removed', async () => {
    await project.write(
      'schema.prisma',
      prisma7SchemaText.replace('title(ops: raw("gin_trgm_ops"))', 'title'),
    );
    await project.runOk('contract', 'emit');
    await project.runOk('db', 'sign');
    await project.runOk('migration', 'plan', '--name', 'baseline');

    expect(await migrateNewDatabase()).toEqual({
      exitCode: expect.not.toBeOneOf([0]),
      output: expect.stringContaining('has no default operator class for access method "gin"'),
    });
  });

  it('is signed with nothing rebuilt once the index was renamed, starting from contract infer', async () => {
    const requiredCapabilities = [...postgres18, ...postgresDriver];
    project.useContract({ path: './contract.prisma', requiredCapabilities });
    await project.runOk('contract', 'infer', '--output', 'contract.prisma');
    const inferred = await project.read('contract.prisma');
    const adopted = inferred.replace(
      '@@index([title], map: "Post_title_idx", type: "gin")',
      '@@index(expression: sql`"title" gin_trgm_ops`, type: "gin", name: "post_title_trgm")',
    );
    expect(adopted).not.toBe(inferred);
    await project.write('contract.prisma', adopted);
    await project.runOk('contract', 'emit');
    const dryRun = await project.runOk('db', 'update', '--dry-run');
    const name = dryRun.match(/post_title_trgm_[0-9a-f]{8}/)?.[0];
    await sql(`ALTER INDEX "Post_title_idx" RENAME TO "${name}"`);
    const second = await project.runOk('db', 'update', '--dry-run');
    await project.runOk('db', 'sign');
    await project.runOk('migration', 'plan', '--name', 'baseline');

    expect(second).toContain('Planned 0 operation(s)');
    expect(await migrateNewDatabase()).toMatchObject({ exitCode: 0 });
  });
});
