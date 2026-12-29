/**
 * Correcting a MongoDB migration that an extension has shipped, for a database that has not applied it.
 *
 * The extension ships the `ops.json` that 8.0.1 wrote, and an application applies it to one database. Then the extension ships the same migration corrected, with another hash. `contract emit` keeps the copy in the application's repository until its folder is deleted. On the first database `db migrate` runs nothing again, applies only a later migration, and `db verify` passes. The other database applies the corrected one.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { timeouts } from '@repo/test-utils';
import { type Collection, MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { fixtureAppDir, writeProjectManifest } from '../utils/cli-test-helpers';
import {
  type JourneyContext,
  latestMigrationDirName,
  latestMigrationToHash,
  migrationStatusAppSpace,
  parseJsonOutput,
  parseMigrationStatusJson,
  runContractEmit,
  runDbVerify,
  runMigrate,
  runMigrationPlan,
  runMigrationStatus,
  selfEmitMigration,
} from '../utils/journey-test-helpers';
import {
  contractSnapshotFile,
  writeMongoExtensionConfig,
  writeMongoPslConfig,
} from '../utils/journey-workspace-helpers';

interface Event {
  _id: number;
  name: string;
  done?: boolean;
}

const SPACE = 'events-pack';
const INVARIANT = 'events-pack:events-done';

/** 8.0.1 wrote `{ name: undefined }` as `{}`, which selects every document. */
const AS_STORED = '{}';
const CORRECTED = '{ name: /^a/ }';

const model = (name: string, fields: string) => `// use prisma-8

model ${name} {
  id   ObjectId @id @map("_id")
${fields}

  @@map("${name.toLowerCase()}s")
}
`;

const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf-8'));

const sorted = (names: readonly string[]) => [...names].sort();

const byId = (events: Collection<Event>) => events.find().sort({ _id: 1 }).toArray();

describe('Journeys (MongoDB): correcting a migration that an extension has shipped', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  let replSet: MongoMemoryReplSet;
  let client: MongoClient;
  const created = new Set<string>();

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      instanceOpts: [
        { launchTimeout: timeouts.spinUpMongoMemoryServer, storageEngine: 'wiredTiger' },
      ],
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    client = new MongoClient(replSet.getUri());
    await client.connect();
  }, timeouts.spinUpMongoMemoryServer);

  afterEach(async () => {
    for (const dir of created) await rm(dir, { recursive: true, force: true }).catch(() => {});
    created.clear();
  });

  afterAll(async () => {
    await client?.close().catch(() => {});
    await replSet?.stop().catch(() => {});
  }, timeouts.spinUpMongoMemoryServer);

  const urlOf = (dbName: string) => {
    const url = new URL(replSet.getUri());
    url.pathname = `/${dbName}`;
    return url.toString();
  };

  const project = (name: string, configOf: (testDir: string) => string): JourneyContext => {
    const testDir = join(fixtureAppDir, name);
    created.add(testDir);
    mkdirSync(join(testDir, 'output'), { recursive: true });
    writeProjectManifest(testDir);
    return { testDir, configPath: configOf(testDir), outputDir: join(testDir, 'output') };
  };

  it.each([
    ['with an invariantId', true],
    ['without an invariantId', false],
  ])('%s: runs nothing again', async (_name, invariant) => {
    const id = Math.random().toString(36).slice(2);
    const [appliedDb, otherDb] = [`extension_${id}`, `extension_other_${id}`];
    const pack = project(`test-mongo-extension-pack-${id}`, (dir) =>
      writeMongoPslConfig(dir, urlOf(`extension_author_${id}`)),
    );
    const app = project(`test-mongo-extension-app-${id}`, (dir) =>
      writeMongoExtensionConfig(dir, urlOf(appliedDb), SPACE),
    );

    const ok = async <T extends { exitCode: number; stdout: string; stderr: string }>(
      run: Promise<T>,
    ): Promise<T> => {
      const result = await run;
      expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
      return result;
    };
    const plan = async (ctx: JourneyContext, contract: string, name: string, from?: string) => {
      writeFileSync(join(ctx.testDir, 'contract.prisma'), contract, 'utf-8');
      await ok(runContractEmit(ctx));
      await ok(
        runMigrationPlan(ctx, ['--name', name, ...(from === undefined ? [] : ['--from', from])]),
      );
      return latestMigrationDirName(ctx);
    };
    /** Ships the pack's contract and migrations to the application, which emits its contract again. */
    const release = async () => {
      const migrationsDir = join(pack.testDir, 'migrations/app');
      const dirNames = readdirSync(migrationsDir).filter((name) =>
        existsSync(join(migrationsDir, name, 'ops.json')),
      );
      const migrations = dirNames.map((dirName) => {
        const metadata = readJson(join(migrationsDir, dirName, 'migration.json'));
        return {
          dirName,
          metadata,
          ops: readJson(join(migrationsDir, dirName, 'ops.json')),
          endContractJson: readJson(
            contractSnapshotFile(pack.testDir, metadata.to, 'contract.json'),
          ),
        };
      });
      const space = {
        contractJson: readJson(join(pack.outputDir, 'contract.json')),
        migrations,
        headRef: {
          formatVersion: 1,
          hash: latestMigrationToHash(pack),
          invariants: invariant ? [INVARIANT] : [],
        },
      };
      writeFileSync(join(app.testDir, 'extension.json'), JSON.stringify(space), 'utf-8');
      await ok(runContractEmit(app));
    };
    const migratedBy = async (dbName: string) =>
      parseJsonOutput<{ migrations: { dirName: string }[] }>(
        await ok(runMigrate(app, ['--db', urlOf(dbName), '--json'])),
      ).migrations.map(({ dirName }) => dirName);
    const statusOf = async (dbName: string, dirName: string) => {
      const status = await runMigrationStatus(app, ['--db', urlOf(dbName), '--json']);
      return migrationStatusAppSpace(parseMigrationStatusJson(status), SPACE).migrations.find(
        (migration) => migration.dirName === dirName,
      )?.status;
    };

    const initial = await plan(pack, model('Audit', '  name String?'), 'initial');
    const values = await plan(
      pack,
      model('Audit', '  name String?\n  age Int?'),
      'values',
      latestMigrationToHash(pack),
    );
    const valuesDir = join(pack.testDir, 'migrations/app', values);
    const scaffold = readFileSync(join(valuesDir, 'migration.ts'), 'utf-8');
    const module = scaffold.match(/from ['"]([^'"]*\/migration)['"]/)?.[1];
    const write = async (filter: string): Promise<string> => {
      const options = `${invariant ? `invariantId: '${INVARIANT}', ` : ''}run: () => rawUpdateMany('events', ${filter}, { $set: { done: true } })`;
      const source = scaffold
        .replace(
          /^import /m,
          () => `import { dataTransform, rawUpdateMany } from '${module}';\nimport `,
        )
        .replace('return [', () => `return [\ndataTransform('events', { ${options} }),\n`);
      writeFileSync(join(valuesDir, 'migration.ts'), source, 'utf-8');
      await ok(selfEmitMigration(pack, ['--dir', valuesDir, '--config', pack.configPath]));
      return readJson(join(valuesDir, 'migration.json')).migrationHash;
    };

    const storedHash = await write(AS_STORED);
    writeFileSync(join(app.testDir, 'contract.prisma'), model('User', '  name String?'), 'utf-8');
    await release();
    await ok(runMigrationPlan(app, ['--name', 'users']));
    const users = latestMigrationDirName(app);

    const documents = [
      { _id: 1, name: 'ann' },
      { _id: 2, name: 'bo' },
    ];
    const events = client.db(appliedDb).collection<Event>('events');
    const otherEvents = client.db(otherDb).collection<Event>('events');
    await events.insertMany(documents);
    await otherEvents.insertMany(documents);
    expect(sorted(await migratedBy(appliedDb))).toEqual(sorted([initial, values, users]));
    const applied = documents.map((document) => ({ ...document, done: true }));
    expect(await byId(events)).toEqual(applied);
    expect(await statusOf(appliedDb, values)).toBe('applied');

    const late = { _id: 3, name: 'abe' };
    await events.insertOne(late);
    const correctedHash = await write(CORRECTED);
    expect(correctedHash).not.toBe(storedHash);
    const copy = join(app.testDir, 'migrations', SPACE, values);
    const hashOfCopy = () => readJson(join(copy, 'migration.json')).migrationHash;
    await release();
    expect(hashOfCopy(), 'contract emit keeps the copy the application has').toBe(storedHash);
    rmSync(copy, { recursive: true });
    await ok(runContractEmit(app));
    expect(hashOfCopy(), 'and writes a deleted one again').toBe(correctedHash);

    expect(await migratedBy(appliedDb), 'before there is a later migration').toEqual([]);
    expect(await statusOf(appliedDb, values), 'what correcting it costs').toBeUndefined();
    await ok(runDbVerify(app));

    const later = await plan(
      pack,
      model('Audit', '  name String?\n  age Int?\n  email String?'),
      'later',
      latestMigrationToHash(pack),
    );
    await release();
    expect(await migratedBy(appliedDb)).toEqual([later]);
    await ok(runDbVerify(app));
    expect(await byId(events)).toEqual([...applied, late]);
    expect(await migratedBy(appliedDb), 'a second run').toEqual([]);

    expect(sorted(await migratedBy(otherDb))).toEqual(sorted([initial, values, later, users]));
    await ok(runDbVerify(app, ['--db', urlOf(otherDb)]));
    expect(await byId(otherEvents)).toEqual([{ _id: 1, name: 'ann', done: true }, documents[1]]);
  });
});
