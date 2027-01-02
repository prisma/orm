#!/usr/bin/env node
/**
 * Saves a sample of every file and database record this release writes, for PostgreSQL and MongoDB, by running the real commands on small projects. `test/stored-files/stored-by-release.test.ts` has every later release read them.
 *
 * Usage, on the release commit and after `pnpm build`, from the repository root:
 *
 *   node test/integration/scripts/save-stored-samples.ts
 *     writes the folder of the root version, then removes the samples of pre-releases. It refuses to replace a release's.
 *   node test/integration/scripts/save-stored-samples.ts --compare build
 *   node test/integration/scripts/save-stored-samples.ts --compare published
 *     writes the samples again, with the built packages or with the ones on the registry, and lists what differs from the saved folder of the root version, or of the newest release that has one, apart from times and what is made from them. It changes no saved file.
 */
import { execFile } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { createDevDatabase, withClient } from '@repo/test-utils';
import { BSON, type Db, type Document, MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { supplyChainSettings } from '../../../scripts/public-api/compat-install.mjs';
import { planWorkspace } from '../../../scripts/release-plan-workspace.ts';

const execFileAsync = promisify(execFile);

const packageRoot = join(import.meta.dirname, '..');
const repoRoot = join(packageRoot, '../..');
const sources = join(import.meta.dirname, 'stored-samples');
const version: string = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')).version;
const everyRelease = join(
  packageRoot,
  'test/fixtures/cli/cli-e2e-test-app/fixtures/stored-by-release',
);
const saved = join(everyRelease, version);

const INVARIANT = 'user-plan-filled';

/** Where the samples are written, and the `prisma` that writes them. */
interface Destination {
  readonly dir: string;
  readonly cli: string;
}

interface Database {
  readonly url: string;
  /** Puts what the project needs in the database before its contract changes. */
  seed(): Promise<void>;
  /** What the commands left in the database, as the text of `database.json`. */
  save(): Promise<string>;
}

interface MigratedDatabase extends Database {
  /** Fills in the `migration.ts` that `migration plan --backfill User.plan` scaffolds. */
  fillMigration(source: string): string;
}

function replaced(text: string, from: string, to: string): string {
  if (!text.includes(from)) throw new Error(`migration.ts does not contain ${from}:\n${text}`);
  return text.replace(from, () => to);
}

function startProject(destination: Destination, name: string, databaseUrl: string) {
  const project = join(destination.dir, name);
  cpSync(join(sources, name), project, {
    recursive: true,
    filter: (file) => !/^(initial|changed)\.(prisma|ts)$/.test(basename(file)),
  });
  const contractExtension = existsSync(join(sources, name, 'initial.ts')) ? '.ts' : '.prisma';
  const run = (cwd: string, script: string, args: readonly string[]) =>
    execFileAsync(process.execPath, [script, ...args], {
      cwd,
      env: { ...process.env, CI: 'false', DO_NOT_TRACK: '1', DATABASE_URL: databaseUrl },
    });
  return {
    project,
    useContract: (file: 'initial' | 'changed') =>
      copyFileSync(
        join(sources, name, `${file}${contractExtension}`),
        join(project, `contract${contractExtension}`),
      ),
    prisma: (...args: readonly string[]) => run(project, destination.cli, args),
    prismaIn: (dir: string, ...args: readonly string[]) =>
      run(join(project, dir), destination.cli, args),
    node: (script: string) => run(project, script, []),
    /** One row of each model, written by the release's own client. */
    writeRows: () =>
      run(project, '--input-type=module', [
        '--eval',
        `import { writeRows } from './application.ts';\nawait writeRows(process.env.DATABASE_URL);`,
      ]),
  };
}

type Project = ReturnType<typeof startProject>;

function plannedMigration(migrations: string, name: string): string {
  const planned = readdirSync(migrations).find((dir) => dir.endsWith(`_${name}`));
  if (planned === undefined) throw new Error(`migration plan wrote no ${name} migration`);
  return planned;
}

/** What the author of an extension with tables of its own does before an application can list it. */
async function writeExtension({ project, prismaIn }: Project): Promise<void> {
  await prismaIn('extension', 'contract', 'emit');
  await prismaIn('extension', 'migration', 'plan', '--name', 'create_audit_event');
  const planned = plannedMigration(join(project, 'extension/migrations/app'), 'create_audit_event');
  await prismaIn('extension', 'migration', 'ref', 'set', 'head', planned);
  const descriptor = join(project, 'extension/control.ts');
  writeFileSync(descriptor, readFileSync(descriptor, 'utf8').replaceAll('MIGRATION', planned));
}

/** A project that deploys with migration files. */
async function saveMigratedProject(running: Project, database: MigratedDatabase): Promise<void> {
  const { project, prisma } = running;
  running.useContract('initial');
  await prisma('contract', 'emit');
  await prisma('migration', 'plan', '--name', 'init');
  await prisma('db', 'migrate');
  await prisma('db', 'sign', '--advance-ref', 'staging');
  await database.seed();

  running.useContract('changed');
  await prisma('contract', 'emit');
  await prisma('migration', 'plan', '--name', 'add_plan', '--backfill', 'User.plan');
  const planned = plannedMigration(join(project, 'migrations/app'), 'add_plan');
  const migrationFile = join(project, 'migrations/app', planned, 'migration.ts');
  writeFileSync(migrationFile, database.fillMigration(readFileSync(migrationFile, 'utf8')));
  await running.node(migrationFile);

  await prisma('migration', 'ref', 'set', 'production', planned);
  await prisma('migration', 'ref', 'invariant', 'add', 'production', INVARIANT);
  await prisma('migration', 'ref', 'policy', 'set', 'production', '--change', 'migrate');
  await prisma('db', 'migrate', '--to', 'production', '--permit-policy-change');
  await running.writeRows();

  writeFileSync(join(project, 'database.json'), await database.save());
}

/** A project without migration files, as `prisma orm init` starts one. */
async function saveUpdatedProject(running: Project, database: Database): Promise<void> {
  running.useContract('initial');
  await running.prisma('contract', 'emit');
  await running.prisma('db', 'init');
  await database.seed();

  running.useContract('changed');
  await running.prisma('contract', 'emit');
  await running.prisma('db', 'update');
  await running.writeRows();

  writeFileSync(join(running.project, 'database.json'), await database.save());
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

async function onPostgres(use: (url: string) => Promise<void>): Promise<void> {
  const server = await createDevDatabase();
  try {
    await withClient(server.connectionString, (client) => client.query(RECORD_STATEMENTS));
    await use(server.connectionString);
  } finally {
    await server.close();
  }
}

function recordedByPostgres(url: string): Promise<string> {
  return withClient(url, async (client) => {
    const statements = await client.query<{ sql: string }>(
      'SELECT sql FROM stored_sample.statements ORDER BY id',
    );
    const tables = await client.query<{ name: string }>(
      "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'prisma' ORDER BY table_name",
    );
    const rows: Record<string, unknown> = {};
    for (const { name } of tables.rows) {
      const recorded = await client.query<{ row: unknown }>(
        `SELECT to_jsonb(t) AS row FROM prisma."${name}" t`,
      );
      rows[name] = recorded.rows.map(({ row }) => row);
    }
    const applicationTables = await client.query<{ name: string }>(
      `SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables WHERE schemaname NOT IN ('prisma', 'stored_sample', 'pg_catalog', 'information_schema') ORDER BY name`,
    );
    const applicationRows: Record<string, readonly string[]> = {};
    for (const { name } of applicationTables.rows) {
      const written = await client.query<{ row: string }>(`SELECT t::text AS row FROM ${name} t`);
      applicationRows[name] = written.rows.map(({ row }) => row);
    }
    return `${JSON.stringify({ statements: statements.rows.map(({ sql }) => sql), rows, applicationRows }, null, 2)}\n`;
  });
}

const savePostgres = (destination: Destination) =>
  onPostgres(async (url) => {
    const running = startProject(destination, 'postgres', url);
    await withClient(url, (client) => client.query('CREATE ROLE app_user'));
    await writeExtension(running);
    await saveMigratedProject(running, {
      url,
      seed: () =>
        withClient(url, async (client) => {
          await client.query(
            `INSERT INTO "user" (id, email, nicknames, scores, "createdAt") VALUES ('018f3c5e-0000-7000-8000-000000000001', 'ada@example.com', '{}', '{}', '2027-01-01T00:00:00Z')`,
          );
        }),
      fillMigration: (source) =>
        [
          [
            'export default class M',
            'const { sql: db } = postgres({\n  contract: contractFromJson<End>(endContract),\n  extensions: [pgvector, audit],\n});\n\nexport default class M',
          ],
          [
            "from '@prisma/orm-postgres/migration';\n",
            "from '@prisma/orm-postgres/migration';\nimport postgres from '@prisma/orm-postgres/runtime';\nimport { contractFromJson } from '@prisma/orm-postgres/static';\nimport pgvector from '@prisma/orm-extension-pgvector/runtime';\nimport audit from '../../../extension/runtime.ts';\n",
          ],
          [
            "'backfill-user-plan', {",
            `'backfill-user-plan', {\n        invariantId: '${INVARIANT}',`,
          ],
          [
            "placeholder('public.User.plan:check')",
            "db.public.user.select('id').where((f, fns) => fns.eq(f.plan, null)).limit(1)",
          ],
          [
            "placeholder('public.User.plan:run')",
            "db.public.user.update({ plan: 'free' }).where((f, fns) => fns.eq(f.plan, null))",
          ],
          [', placeholder }', ' }'],
        ].reduce((text, [from = '', to = '']) => replaced(text, from, to), source),
      save: () => recordedByPostgres(url),
    });
  });

const savePostgresDbUpdate = (destination: Destination) =>
  onPostgres((url) =>
    saveUpdatedProject(startProject(destination, 'postgres-db-update', url), {
      url,
      seed: async () => {},
      save: () => recordedByPostgres(url),
    }),
  );

/** An operation that names a value of each BSON type JSON cannot hold, and changes nothing. */
const EVERY_BSON_VALUE = `dataTransform('every-bson-value', {
        run: () =>
          rawUpdateMany(
            'users',
            {
              plan: {
                $in: [
                  new ObjectId('65f0000000000000000000ff'),
                  new Date('2027-01-02T03:04:05.678Z'),
                  new Date('1969-07-20T20:17:40Z'),
                  Long.fromString('9007199254740993'),
                  new Double(5),
                  new Decimal128('1.50'),
                  Number.NaN,
                  new Binary(new Uint8Array([1, 2]), 5),
                  new Timestamp({ t: 1, i: 2 }),
                  /^nobody@/i,
                  new BSONRegExp('a b', 'x'),
                  new Code('f()', { scope: new Date('2027-01-02T03:04:05Z') }),
                  new BSONSymbol('symbol'),
                  new MinKey(),
                  new MaxKey(),
                ],
              },
            },
            { $set: { nicknames: [] } },
          ),
      }),`;

async function recordedByMongo(db: Db): Promise<string> {
  const collections: Document[] = [];
  const listed = await db.listCollections({}, { nameOnly: true }).toArray();
  for (const { name } of listed.sort((a, b) => String(a.name).localeCompare(String(b.name)))) {
    const collection = db.collection(String(name));
    const [info] = await db.listCollections({ name }).toArray();
    const indexes = await collection.listIndexes().toArray();
    collections.push({
      name: String(name),
      options: Reflect.get(Object(info), 'options'),
      indexes: indexes.filter((index) => String(index['name']) !== '_id_'),
      documents: await collection.find().toArray(),
    });
  }
  return `${BSON.EJSON.stringify({ collections }, undefined, 2, { relaxed: false })}\n`;
}

async function saveMongo(destination: Destination): Promise<void> {
  const server = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  const client = new MongoClient(server.getUri(), { promoteValues: false });
  const database = (name: string) => {
    const url = new URL(server.getUri());
    url.pathname = `/${name}`;
    const db = client.db(name);
    return { url: url.toString(), db, save: () => recordedByMongo(db) };
  };
  try {
    const migrated = database('migrated');
    const updated = database('updated');
    const prisma6 = database('prisma6');
    const typescript = database('typescript');
    await allDone([
      saveMigratedProject(startProject(destination, 'mongo', migrated.url), {
        ...migrated,
        seed: async () => {
          await migrated.db.collection('users').insertOne({
            _id: new BSON.ObjectId('65f000000000000000000001'),
            email: 'ada@example.com',
            logins: new BSON.Double(3),
            nicknames: [],
            scores: [],
          });
        },
        fillMigration: (source) =>
          [
            [
              "dataTransform('User.plan', {",
              `${EVERY_BSON_VALUE}\n      dataTransform('User.plan', {\n        invariantId: '${INVARIANT}',`,
            ],
            [
              "from '@prisma/orm-mongo/migration';\n",
              "from '@prisma/orm-mongo/migration';\nimport {\n  Binary,\n  BSONRegExp,\n  BSONSymbol,\n  Code,\n  Decimal128,\n  Double,\n  Long,\n  MaxKey,\n  MinKey,\n  ObjectId,\n  Timestamp,\n} from '@prisma/orm-mongo/bson';\n",
            ],
            ["placeholder('User.plan:update')", "{ $set: { plan: 'free' } }"],
            ['  placeholder,\n', ''],
          ].reduce((text, [from = '', to = '']) => replaced(text, from, to), source),
      }),
      saveUpdatedProject(startProject(destination, 'mongo-db-update', updated.url), {
        ...updated,
        seed: async () => {},
      }),
      saveUpdatedProject(startProject(destination, 'mongo-prisma6', prisma6.url), {
        ...prisma6,
        seed: async () => {
          await prisma6.db.collection('notes').insertOne({
            _id: new BSON.ObjectId('65f000000000000000000001'),
            title: 'Travel',
            views: BSON.Long.fromNumber(7),
            synced_at: new BSON.Timestamp({ t: 1_700_000_000, i: 1 }),
          });
        },
      }),
      saveUpdatedProject(startProject(destination, 'mongo-typescript', typescript.url), {
        ...typescript,
        seed: async () => {
          await typescript.db.collection('contents').insertOne({
            _id: new BSON.ObjectId('65f000000000000000000001'),
            kind: 'post',
            title: 'Travel',
            written_by: { name: 'Ada' },
            comments: [{ text: 'Rome' }],
          });
        },
      }),
    ]);
  } finally {
    await client.close();
    await server.stop();
  }
}

/** Waits for every one, so that no command still runs when a failure is reported. */
async function allDone(running: readonly Promise<void>[]): Promise<void> {
  const failures = (await Promise.allSettled(running)).flatMap((result) =>
    result.status === 'rejected' ? [result.reason] : [],
  );
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) throw new AggregateError(failures, 'Several samples failed');
}

async function writeSamples(destination: Destination): Promise<void> {
  rmSync(destination.dir, { recursive: true, force: true });
  try {
    await allDone([
      savePostgres(destination),
      savePostgresDbUpdate(destination),
      saveMongo(destination),
    ]);
  } catch (error) {
    rmSync(destination.dir, { recursive: true, force: true });
    throw error;
  }
}

const built: Destination = {
  dir: join(everyRelease, '.being-written'),
  cli: join(repoRoot, 'packages/1-framework/3-tooling/cli/dist/bin.mjs'),
};

/** A project outside the workspace with the packages the registry has for the root version. */
async function published(): Promise<Destination> {
  const dir = join(repoRoot, 'wip/published-stored-samples');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const plan = planWorkspace(repoRoot, version);
  const { devDependencies } = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8'));
  const dependencies = {
    '@prisma/cli-engine': devDependencies['@prisma/cli-engine'],
    ...Object.fromEntries(
      Object.entries(plan)
        .filter(([name]) =>
          /\/orm-(framework|toolchain|postgres|mongo|(family|target)-(sql|postgres|mongo)|extension-pgvector)$/.test(
            name,
          ),
        )
        .map(([name, release]) => [name, release.version]),
    ),
  };
  writeFileSync(
    join(dir, 'package.json'),
    `${JSON.stringify({ private: true, type: 'module', dependencies }, null, 2)}\n`,
  );
  const cli = join(dir, 'prisma.mjs');
  writeFileSync(
    cli,
    "import { runOrmBin } from '@prisma/orm-toolchain/cli';\n\nawait runOrmBin();\n",
  );
  const settings = supplyChainSettings(readFileSync(join(repoRoot, 'pnpm-workspace.yaml'), 'utf8'));
  writeFileSync(
    join(dir, 'pnpm-workspace.yaml'),
    `${JSON.stringify({ packages: [], ...settings }, null, 2)}\n`,
  );
  await execFileAsync('pnpm', ['install', '--no-frozen-lockfile', '--ignore-scripts'], {
    cwd: dir,
  });
  return { dir: join(dir, 'samples'), cli };
}

/** Every file of the samples under `dir`, with the values that differ in each run replaced by what they are. */
function comparable(dir: string): ReadonlyMap<string, string> {
  const files = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
  const migrationNames = new Set<string>();
  const migrationHashes = new Map<string, string>();
  for (const file of files.filter((path) => basename(path) === 'migration.json')) {
    const name = basename(dirname(file));
    migrationNames.add(name);
    const hash: string = JSON.parse(readFileSync(file, 'utf8')).migrationHash;
    migrationHashes.set(
      hash,
      hash.replace(
        /[0-9a-f]+$/,
        (digits) => `<${digits.length} digits, hash of ${name.slice(name.indexOf('_') + 1)}>`,
      ),
    );
  }
  const withoutTimes = (text: string) => {
    let result = text;
    for (const name of migrationNames) {
      result = result.replaceAll(name, `<time>${name.slice(name.indexOf('_'))}`);
    }
    for (const [hash, name] of migrationHashes) result = result.replaceAll(hash, name);
    return result
      .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)/g, '<time>')
      .replace(/("\$date": \{\s*"\$numberLong": )"\d+"/g, '$1"<time>"')
      .replace(/("\$oid": )"[0-9a-f]{24}"/g, '$1"<id>"');
  };
  return new Map(
    files.map((file) => [
      withoutTimes(relative(dir, file)),
      withoutTimes(readFileSync(file, 'utf8')),
    ]),
  );
}

/** The folder of the root version, or of the newest release before it, because most releases save none. */
function newestSaved(): string {
  if (existsSync(saved)) return saved;
  const newest = readdirSync(everyRelease, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map(({ name }) => name)
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    .at(-1);
  if (newest === undefined) throw new Error(`${relative(repoRoot, everyRelease)} has no samples`);
  return join(everyRelease, newest);
}

async function compareWithSaved(destination: Destination): Promise<void> {
  const compared = newestSaved();
  await writeSamples(destination);
  const [before, after] = [comparable(compared), comparable(destination.dir)];
  const different = [...new Set([...before.keys(), ...after.keys()])]
    .filter((file) => before.get(file) !== after.get(file))
    .sort();
  if (different.length === 0) {
    rmSync(destination.dir, { recursive: true });
    console.log(`All ${before.size} files are what ${relative(repoRoot, compared)} holds.`);
    return;
  }
  console.error(
    `${different.length} of ${before.size} files differ from ${relative(repoRoot, compared)}. Compare them with ${relative(repoRoot, destination.dir)}:\n${different.map((file) => `  ${file}`).join('\n')}`,
  );
  process.exitCode = 1;
}

const isPreRelease = (release: string) => release.includes('-');

async function saveRelease(): Promise<void> {
  if (existsSync(saved) && !isPreRelease(version)) {
    throw new Error(
      `${relative(repoRoot, saved)} exists, and a release's sample is never saved again`,
    );
  }
  await writeSamples(built);
  for (const entry of readdirSync(everyRelease, { withFileTypes: true })) {
    if (entry.isDirectory() && isPreRelease(entry.name) && entry.name !== basename(built.dir))
      rmSync(join(everyRelease, entry.name), { recursive: true });
  }
  renameSync(built.dir, saved);
  console.log(`Saved ${relative(repoRoot, saved)}`);
}

const { compare } = parseArgs({ options: { compare: { type: 'string' } } }).values;
if (compare === undefined) await saveRelease();
else if (compare === 'build') await compareWithSaved(built);
else if (compare === 'published') await compareWithSaved(await published());
else throw new Error(`--compare takes build or published, not ${compare}`);
