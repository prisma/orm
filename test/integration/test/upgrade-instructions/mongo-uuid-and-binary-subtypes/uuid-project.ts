import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import mongo from '@internal/mongo/runtime';
import { contractFromJson } from '@internal/mongo/static';
import { timeouts } from '@repo/test-utils';
import { Binary, MongoClient, UUID } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { dirname, join } from 'pathe';
import { afterAll, beforeAll, expect } from 'vitest';
import { fixtureAppDir, writeProjectManifest } from '../../utils/cli-test-helpers';
import {
  type JourneyContext,
  latestMigrationDirName,
  runContractEmit,
  runDbVerify,
  runMigrate,
  runMigrationPlan,
  selfEmitMigration,
} from '../../utils/journey-test-helpers';
import { writeMongoPslConfig } from '../../utils/journey-workspace-helpers';

const SCRIPT_PATHS = {
  app: 'upgrade-instructions/pending/mongo-uuid-and-binary-subtypes/app/scripts/mongo-uuids.mjs',
} as const;

const here = dirname(fileURLToPath(import.meta.url));
export const integrationPackage = join(here, '../../..');
export const repoRoot = join(here, '../../../../..');
export const script = join(repoRoot, SCRIPT_PATHS.app);

export const ada = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';
export const bob = 'b0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';
export const plain = (text: string) => new Binary(new UUID(text).buffer, 0);
export const NOT_A_UUID = {
  $ne: null,
  $not: {
    $gte: new UUID('00000000-0000-0000-0000-000000000000'),
    $lte: new UUID('ffffffff-ffff-ffff-ffff-ffffffffffff'),
  },
};

/** One UUID, and its bytes as each older driver stored them. */
export const LEGACY_UUID = '00112233-4455-6677-8899-aabbccddeeff';
export const LEGACY_BYTES = {
  python: '00112233-4455-6677-8899-aabbccddeeff',
  csharp: '33221100-5544-7766-8899-aabbccddeeff',
  java: '77665544-3322-1100-ffee-ddccbbaa9988',
} as const;

export type Row = Readonly<Record<string, unknown>>;

/** The ORM over a contract the test writes, whose types are not known here. */
interface Collection {
  where(filter: unknown): Collection;
  include(relation: string): Collection;
  orderBy(order: Row): Collection;
  all(): Promise<Row[]>;
  first(): Promise<Row | null>;
  create(data: Row): Promise<Row>;
  updateFirst(data: Row): Promise<Row | null>;
}

interface UntypedClient {
  readonly orm: { readonly users: Collection };
}

/** A MongoDB server for a test file, and a function that starts a new project with a database of its own on it. */
export function projectsOnOneServer() {
  let replSet: MongoMemoryReplSet;
  let client: MongoClient;
  const created: string[] = [];

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      instanceOpts: [
        { launchTimeout: timeouts.spinUpMongoMemoryServer, storageEngine: 'wiredTiger' },
      ],
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    client = await MongoClient.connect(replSet.getUri());
  }, timeouts.spinUpMongoMemoryServer);

  afterAll(async () => {
    for (const dir of created) await rm(dir, { recursive: true, force: true });
    await client?.close();
    await replSet?.stop();
  }, timeouts.spinUpMongoMemoryServer);

  let projects = 0;

  function project() {
    projects += 1;
    const dbName = `uuids_${projects}`;
    const url = replSet.getUri(dbName);
    const testDir = join(fixtureAppDir, `test-mongo-uuid-${Date.now()}-${projects}`);
    const outputDir = join(testDir, 'output');
    mkdirSync(outputDir, { recursive: true });
    created.push(testDir);
    writeProjectManifest(testDir);
    const ctx: JourneyContext = {
      testDir,
      outputDir,
      configPath: writeMongoPslConfig(testDir, url),
    };
    let origin: string | undefined;
    let steps = 0;

    async function emit(psl: string): Promise<void> {
      writeFileSync(join(testDir, 'contract.prisma'), psl);
      const emitted = await runContractEmit(ctx);
      expect(emitted.exitCode, emitted.stderr).toBe(0);
    }

    /** Emits the contract, plans the change from the last migration, and applies it. `convert` names a field whose values are already rewritten: its data transform is deleted from the plan, as the instructions say. */
    async function migrateTo(psl: string, options: { readonly convert?: string } = {}) {
      await emit(psl);
      steps += 1;
      const planned = await runMigrationPlan(ctx, [
        ...['--name', `step-${steps}`],
        ...(origin === undefined ? [] : ['--from', origin]),
        ...(options.convert === undefined ? [] : ['--convert', options.convert]),
      ]);
      const output = `${planned.stdout}\n${planned.stderr}`;
      expect(planned.exitCode, output).toBe(0);
      const latest = latestMigrationDirName(ctx);
      if (latest === origin) return output;
      origin = latest;
      if (options.convert !== undefined) {
        const dir = join(testDir, 'migrations/app', latest);
        const file = join(dir, 'migration.ts');
        const source = readFileSync(file, 'utf-8');
        const edited = source.replace(/ {6}dataTransform\([\s\S]*?\n {6}\}\),\n/, '');
        expect(edited).not.toBe(source);
        writeFileSync(file, edited);
        const emitted = await selfEmitMigration(ctx, ['--dir', dir, '--config', ctx.configPath]);
        expect(emitted.exitCode, `${emitted.stdout}\n${emitted.stderr}`).toBe(0);
      }
      const migrated = await runMigrate(ctx);
      expect(migrated.exitCode, `${migrated.stdout}\n${migrated.stderr}`).toBe(0);
      return output;
    }

    async function verify(): Promise<void> {
      const verified = await runDbVerify(ctx);
      expect(verified.exitCode, `${verified.stdout}\n${verified.stderr}`).toBe(0);
    }

    function connect(): UntypedClient {
      const contractJson = JSON.parse(readFileSync(join(outputDir, 'contract.json'), 'utf-8'));
      return mongo({
        contract: contractFromJson(contractJson),
        mongoClient: client,
        dbName,
      } as never) as unknown as UntypedClient;
    }

    const env = { ...process.env, DATABASE_URL: url };

    /** Runs the script and returns its lines, or fails when it ends with another status. */
    function run(args: string, status = 0, databaseUrl = url): string[] {
      const result = spawnSync(process.execPath, [script, ...args.split(' ')], {
        cwd: integrationPackage,
        env: { ...env, DATABASE_URL: databaseUrl },
        encoding: 'utf-8',
      });
      expect(result.status, `${result.stdout}${result.stderr}`).toBe(status);
      return `${result.stdout}${result.stderr}`.trimEnd().split('\n');
    }

    return { migrateTo, verify, connect, run, env, url, dbName, mongoDb: client.db(dbName) };
  }

  return project;
}
