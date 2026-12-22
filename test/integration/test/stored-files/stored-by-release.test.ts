import { cpSync, globSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { assertContractHashes, type NormalizeStorage } from '@internal/contract/hashing';
import { MongoContractSerializer } from '@internal/family-mongo/ir';
import { createSnapshotContentVerifier } from '@internal/migration-tools/contract-snapshot-store';
import { readMigrationPackage } from '@internal/migration-tools/migration-reading';
import type { MigrationOps } from '@internal/migration-tools/package';
import { readRef } from '@internal/migration-tools/refs';
import { deserializeMongoOps, serializeMongoOps } from '@internal/target-mongo/control';
import postgresTarget from '@internal/target-postgres/control';
import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { BSON, type Document, MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { basename, dirname, join } from 'pathe';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixtureAppDir, runOnEngine } from '../utils/cli-test-helpers';

const samplesDir = join(fixtureAppDir, 'fixtures/stored-by-release');
const releases = readdirSync(samplesDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map(({ name }) => name);

interface RunningDatabase {
  readonly url: string;
  /** Prisma's own records of the application, which a command with nothing to do leaves as they are. */
  applicationRecords(): Promise<unknown>;
  close(): Promise<void>;
}

interface Target {
  readonly name: string;
  readonly contracts: {
    deserializeContract(json: unknown): unknown;
    readonly normalizeStorage: NormalizeStorage;
  };
  readonly readsAgainAs: (ops: MigrationOps) => unknown;
  /** Starts a database that holds what the release left in it. */
  readonly restore: (databaseJson: string) => Promise<RunningDatabase>;
}

const targets: readonly Target[] = [
  {
    name: 'postgres',
    contracts: new PostgresContractSerializer(),
    readsAgainAs: (ops) => postgresTarget.readOperations(ops),
    restore: restorePostgres,
  },
  {
    name: 'mongo',
    contracts: new MongoContractSerializer(),
    readsAgainAs: (ops) => JSON.parse(serializeMongoOps(deserializeMongoOps(ops))),
    restore: restoreMongo,
  },
];

async function restorePostgres(databaseJson: string): Promise<RunningDatabase> {
  const saved: { statements: string[]; rows: Record<string, unknown[]> } = JSON.parse(databaseJson);
  const server = await createDevDatabase();
  const rowsOf = (table: string) => `jsonb_populate_recordset(null::prisma."${table}", $1::jsonb)`;
  await withClient(server.connectionString, async (client) => {
    for (const statement of saved.statements) await client.query(statement);
    for (const [table, rows] of Object.entries(saved.rows)) {
      await client.query(`INSERT INTO prisma."${table}" SELECT * FROM ${rowsOf(table)}`, [
        JSON.stringify(rows),
      ]);
    }
    await client.query(
      `SELECT setval(pg_get_serial_sequence('prisma.ledger', 'id'), (SELECT max(id) FROM prisma.ledger))`,
    );
  });
  return {
    url: server.connectionString,
    applicationRecords: () =>
      withClient(server.connectionString, async (client) => ({
        signatures: (
          await client.query(`SELECT to_jsonb(t) FROM prisma.signatures t WHERE space = 'app'`)
        ).rows,
        config: (await client.query('SELECT to_jsonb(t) FROM prisma.config t')).rows,
        ledger: (
          await client.query(
            `SELECT to_jsonb(t) FROM prisma.ledger t WHERE space = 'app' ORDER BY id`,
          )
        ).rows,
      })),
    close: () => server.close(),
  };
}

async function restoreMongo(databaseJson: string): Promise<RunningDatabase> {
  const saved: {
    collections: { name: string; options: Document; indexes: Document[]; documents: Document[] }[];
  } = BSON.EJSON.parse(databaseJson, { relaxed: false });
  const server = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  const client = await new MongoClient(server.getUri()).connect();
  const db = client.db('stored_sample');
  for (const { name, options, indexes, documents } of saved.collections) {
    await db.command({ create: name, ...options });
    if (indexes.length > 0) await db.command({ createIndexes: name, indexes });
    if (documents.length > 0) await db.collection(name).insertMany(documents);
  }
  const url = new URL(server.getUri());
  url.pathname = '/stored_sample';
  return {
    url: url.toString(),
    applicationRecords: async () => ({
      signatures: await db
        .collection<{ _id: string }>('prisma_signatures')
        .find({ _id: 'app' })
        .toArray(),
      config: await db.collection('prisma_config').find().toArray(),
      ledger: await db
        .collection('prisma_ledger')
        .find({ space: 'app' })
        .sort({ _id: 1 })
        .toArray(),
    }),
    close: async () => {
      await client.close();
      await server.stop();
    },
  };
}

function filesUnder(dir: string): Record<string, string> {
  return Object.fromEntries(
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .sort()
      .map((file) => [file.slice(dir.length + 1), readFileSync(file, 'utf8')]),
  );
}

describe.each(releases.flatMap((release) => targets.map((target) => ({ release, target }))))(
  'the files and records $release wrote for $target.name',
  ({ release, target }) => {
    const sample = join(samplesDir, release, target.name);
    const saved = (pattern: string) => globSync(join(sample, pattern)).sort();
    const json = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
    const contracts = [...saved('contract.json'), ...saved('migrations/snapshots/*/contract.json')];
    const migrations = saved('migrations/app/*/migration.json').map((file) => dirname(file));
    const refs = saved('migrations/app/refs/*.json');

    it('are the files a project has, each in format version 1', () => {
      expect({
        contracts: contracts.length,
        migrations: migrations.length,
        refs: refs.map((file) => basename(file)),
        otherVersions: [
          ...contracts,
          ...migrations.map((dir) => join(dir, 'migration.json')),
          ...refs,
        ].filter((file) => json(file).formatVersion !== 1),
      }).toEqual({
        contracts: 3,
        migrations: 2,
        refs: ['db.json', 'production.json', 'staging.json'],
        otherVersions: [],
      });
    });

    it('include contracts that read, and whose recorded hashes are the ones computed from them', () => {
      for (const file of contracts) {
        const contract = json(file);
        target.contracts.deserializeContract(contract);
        assertContractHashes({
          contracts: [
            {
              name: file,
              contract,
              storageHash: contract.storage.storageHash,
              profileHash: contract.profileHash,
              ...(contract.execution === undefined
                ? {}
                : { executionHash: contract.execution.executionHash }),
            },
          ],
          normalizeStorage: target.contracts.normalizeStorage,
        });
      }
    });

    it('include migrations the commands read, whose operations keep their content and key order', async () => {
      for (const dir of migrations) {
        const migration = await readMigrationPackage(dir, {
          migrationsDir: join(sample, 'migrations'),
          verifySnapshotContent: createSnapshotContentVerifier(target.contracts.normalizeStorage),
        });
        expect(migration.endContractJson).toBeDefined();
        expect(JSON.stringify(target.readsAgainAs(migration.ops), null, 2)).toBe(
          readFileSync(join(dir, 'ops.json'), 'utf8').trimEnd(),
        );
      }
    });

    it('include refs that read with everything they hold', async () => {
      for (const file of refs) {
        const { formatVersion: _, ...held } = json(file);
        expect(await readRef(dirname(file), basename(file, '.json'))).toEqual(held);
      }
    });

    describe('in a project on a database restored from them', {
      timeout: timeouts.spinUpMongoMemoryServer,
    }, () => {
      let database: RunningDatabase;
      let project: { readonly testDir: string; readonly configPath: string };

      beforeAll(async () => {
        const testDir = mkdtempSync(join(fixtureAppDir, 'test-stored-by-release-'));
        cpSync(sample, testDir, { recursive: true });
        project = { testDir, configPath: join(testDir, 'prisma.config.ts') };
        database = await target.restore(readFileSync(join(sample, 'database.json'), 'utf8'));
      }, timeouts.spinUpMongoMemoryServer);

      afterAll(async () => {
        await database?.close();
        rmSync(project.testDir, { recursive: true, force: true });
      }, timeouts.spinUpMongoMemoryServer);

      it('db migrate, db verify and migration status find nothing to do, and no file or record changes', async () => {
        const records = await database.applicationRecords();
        const run = async (...command: string[]) => {
          const result = await runOnEngine(project, [...command, '--db', database.url, '--json']);
          expect(result.exitCode, `${command.join(' ')}: ${result.stdout}${result.stderr}`).toBe(0);
          return result.presented?.data;
        };

        const applied = migrations.map((dir) => ({ dirName: basename(dir) }));
        expect(await run('db', 'migrate', '--to', 'production')).toMatchObject({ migrations: [] });
        expect(await run('db', 'verify')).toMatchObject({
          outcome: 'match',
          spaces: [{ spaceId: 'app', issues: [], warnings: [] }],
          unclaimed: [],
        });
        expect(await run('migration', 'status', '--to', 'production')).toMatchObject({
          spaces: [
            {
              spaceId: 'app',
              state: 'up-to-date',
              migrations: expect.arrayContaining(
                applied.map((migration) =>
                  expect.objectContaining({ ...migration, status: 'applied' }),
                ),
              ),
            },
          ],
          policies: { change: ['migrate'] },
          policyDifferences: [],
        });

        expect(await database.applicationRecords()).toEqual(records);
        expect(filesUnder(project.testDir)).toEqual(filesUnder(sample));
      });

      it('contract emit writes the same contract, and migration check accepts the migrations', async () => {
        for (const command of [
          ['migration', 'check'],
          ['contract', 'emit'],
        ]) {
          const result = await runOnEngine(project, command);
          expect(result.exitCode, `${command.join(' ')}: ${result.stderr}`).toBe(0);
        }
        expect(readFileSync(join(project.testDir, 'contract.json'), 'utf8')).toBe(
          readFileSync(join(sample, 'contract.json'), 'utf8'),
        );
      });
    });
  },
);

it('there is a sample of every target for each release that has one', () => {
  expect(releases).not.toEqual([]);
  expect(releases.map((release) => readdirSync(join(samplesDir, release)).sort())).toEqual(
    releases.map(() => ['mongo', 'postgres']),
  );
});
