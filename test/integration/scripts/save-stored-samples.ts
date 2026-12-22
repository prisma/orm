#!/usr/bin/env node
/**
 * Saves a sample of every file and database record this release writes, for PostgreSQL and MongoDB, by running the real commands on a small project of each. `test/stored-files/stored-by-release.test.ts` has every later release read them.
 *
 * Usage, on the release commit and after `pnpm build`: node test/integration/scripts/save-stored-samples.ts
 *
 * It writes the folder of the root version, removes the samples of earlier pre-releases, and refuses to replace a release's.
 */
import { execFile } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, relative } from 'node:path';
import { promisify } from 'node:util';
import { createDevDatabase, withClient } from '@repo/test-utils';
import { BSON, type Document, MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

const execFileAsync = promisify(execFile);

const packageRoot = join(import.meta.dirname, '..');
const repoRoot = join(packageRoot, '../..');
const cli = join(repoRoot, 'packages/1-framework/3-tooling/cli/dist/bin.mjs');
const sources = join(import.meta.dirname, 'stored-samples');
const { version } = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));
const everyRelease = join(
  packageRoot,
  'test/fixtures/cli/cli-e2e-test-app/fixtures/stored-by-release',
);
const samples = join(everyRelease, version);

const INVARIANT = 'user-plan-filled';

interface Database {
  readonly name: 'postgres' | 'mongo';
  readonly url: string;
  /** Puts one user without a plan in the database. */
  seed(): Promise<void>;
  /** Fills in the `migration.ts` that `migration plan --backfill User.plan` scaffolds. */
  fillMigration(source: string): string;
  /** What the commands left in the database, as the text of `database.json`. */
  save(): Promise<string>;
}

function replaced(text: string, from: string, to: string): string {
  if (!text.includes(from)) throw new Error(`migration.ts does not contain ${from}`);
  return text.replace(from, () => to);
}

async function saveProject(database: Database): Promise<void> {
  const project = join(samples, database.name);
  const source = join(sources, database.name);
  const run = (script: string, ...args: readonly string[]) =>
    execFileAsync(process.execPath, [script, ...args], {
      cwd: project,
      env: { ...process.env, CI: 'false', DO_NOT_TRACK: '1', DATABASE_URL: database.url },
    });
  const prisma = (...args: readonly string[]) => run(cli, ...args);

  mkdirSync(project, { recursive: true });
  copyFileSync(join(source, 'prisma.config.ts'), join(project, 'prisma.config.ts'));
  copyFileSync(join(source, 'initial.prisma'), join(project, 'contract.prisma'));
  await prisma('contract', 'emit');
  await prisma('migration', 'plan', '--name', 'init');
  await prisma('db', 'migrate');
  await prisma('db', 'sign', '--advance-ref', 'staging');
  await database.seed();

  copyFileSync(join(source, 'changed.prisma'), join(project, 'contract.prisma'));
  await prisma('contract', 'emit');
  await prisma('migration', 'plan', '--name', 'add_plan', '--backfill', 'User.plan');
  const migrations = join(project, 'migrations/app');
  const planned = readdirSync(migrations).find((name) => name.endsWith('_add_plan'));
  if (planned === undefined) throw new Error('migration plan wrote no add_plan migration');
  const migrationFile = join(migrations, planned, 'migration.ts');
  writeFileSync(migrationFile, database.fillMigration(readFileSync(migrationFile, 'utf8')));
  await run(migrationFile);

  await prisma('migration', 'ref', 'set', 'production', planned);
  await prisma('migration', 'ref', 'invariant', 'add', 'production', INVARIANT);
  await prisma('migration', 'ref', 'policy', 'set', 'production', '--change', 'migrate');
  await prisma('db', 'migrate', '--to', 'production', '--permit-policy-change');

  writeFileSync(join(project, 'database.json'), await database.save());
}

const RECORD_STATEMENTS = `
  CREATE SCHEMA stored_sample;
  CREATE TABLE stored_sample.statements (id serial PRIMARY KEY, sql text NOT NULL);
  CREATE FUNCTION stored_sample.record() RETURNS event_trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF NOT EXISTS (SELECT FROM pg_event_trigger_ddl_commands() WHERE in_extension) THEN
      INSERT INTO stored_sample.statements (sql) VALUES (current_query());
    END IF;
  END $$;
  CREATE EVENT TRIGGER stored_sample ON ddl_command_end EXECUTE FUNCTION stored_sample.record();
`;

async function savePostgres(): Promise<void> {
  const server = await createDevDatabase();
  try {
    await withClient(server.connectionString, (client) => client.query(RECORD_STATEMENTS));
    await saveProject({
      name: 'postgres',
      url: server.connectionString,
      seed: () =>
        withClient(server.connectionString, async (client) => {
          await client.query(
            `INSERT INTO "user" (id, email, nicknames, scores) VALUES (gen_random_uuid(), 'ada@example.com', '{}', '{}')`,
          );
        }),
      fillMigration: (source) =>
        [
          [
            'export default class M',
            'const { sql: db } = postgres({\n  contract: contractFromJson<End>(endContract),\n  extensions: [pgvector],\n});\n\nexport default class M',
          ],
          [
            "from '@prisma/orm-postgres/migration';\n",
            "from '@prisma/orm-postgres/migration';\nimport postgres from '@prisma/orm-postgres/runtime';\nimport { contractFromJson } from '@prisma/orm-postgres/static';\nimport pgvector from '@prisma/orm-extension-pgvector/runtime';\n",
          ],
          [
            "'backfill-user-plan', {",
            `'backfill-user-plan', {\n        invariantId: '${INVARIANT}',`,
          ],
          [
            "placeholder('User.plan:check')",
            "db.public.user.select('id').where((f, fns) => fns.eq(f.plan, null)).limit(1)",
          ],
          [
            "placeholder('User.plan:run')",
            "db.public.user.update({ plan: 'free' }).where((f, fns) => fns.eq(f.plan, null))",
          ],
          [', placeholder }', ' }'],
        ].reduce((text, [from = '', to = '']) => replaced(text, from, to), source),
      save: () =>
        withClient(server.connectionString, async (client) => {
          const statements = await client.query<{ sql: string }>(
            'SELECT sql FROM stored_sample.statements ORDER BY id',
          );
          const tables = await client.query<{ name: string }>(
            "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'prisma' ORDER BY table_name",
          );
          const rows: Record<string, unknown> = {};
          for (const { name } of tables.rows) {
            const saved = await client.query<{ row: unknown }>(
              `SELECT to_jsonb(t) AS row FROM prisma."${name}" t`,
            );
            rows[name] = saved.rows.map(({ row }) => row);
          }
          return `${JSON.stringify({ statements: statements.rows.map(({ sql }) => sql), rows }, null, 2)}\n`;
        }),
    });
  } finally {
    await server.close();
  }
}

async function saveMongo(): Promise<void> {
  const server = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  const client = new MongoClient(server.getUri(), { promoteValues: false });
  try {
    const url = new URL(server.getUri());
    url.pathname = '/stored_sample';
    const db = client.db('stored_sample');
    await saveProject({
      name: 'mongo',
      url: url.toString(),
      seed: async () => {
        await db
          .collection('users')
          .insertOne({ email: 'ada@example.com', nicknames: [], scores: [] });
      },
      fillMigration: (source) =>
        [
          [
            "dataTransform('User.plan', {",
            `dataTransform('User.plan', {\n        invariantId: '${INVARIANT}',`,
          ],
          ["placeholder('User.plan:update')", "{ $set: { plan: 'free' } }"],
          ['  placeholder,\n', ''],
        ].reduce((text, [from = '', to = '']) => replaced(text, from, to), source),
      save: async () => {
        const collections: Document[] = [];
        const listed = await db.listCollections({}, { nameOnly: true }).toArray();
        for (const { name } of listed.sort((a, b) =>
          String(a.name).localeCompare(String(b.name)),
        )) {
          const collection = db.collection(String(name));
          const [info] = await db.listCollections({ name }).toArray();
          const indexes = await collection.listIndexes().toArray();
          collections.push({
            name: String(name),
            options: Reflect.get(Object(info), 'options'),
            indexes: indexes.filter((index) => String(index['name']) !== '_id_'),
            documents: String(name).startsWith('prisma_') ? await collection.find().toArray() : [],
          });
        }
        return `${BSON.EJSON.stringify({ collections }, undefined, 2, { relaxed: false })}\n`;
      },
    });
  } finally {
    await client.close();
    await server.stop();
  }
}

const isPreRelease = (release: string) => release.includes('-');

if (existsSync(samples) && !isPreRelease(version)) {
  throw new Error(
    `${relative(repoRoot, samples)} exists, and a release's sample is never saved again`,
  );
}
for (const entry of readdirSync(everyRelease, { withFileTypes: true })) {
  if (entry.isDirectory() && isPreRelease(entry.name))
    rmSync(join(everyRelease, entry.name), { recursive: true });
}
await savePostgres();
await saveMongo();
console.log(`Saved ${relative(repoRoot, samples)}`);
