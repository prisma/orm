/**
 * `Time` and `Duration` fields in migrations (MongoDB): the upgrade of a project and database that 8.0.1 made, whose validators say only that these fields are strings, and a field whose type changes between `String` and `Time`. Each runs with the saved contract and without it.
 */

import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { timeouts } from '@repo/test-utils';
import { type Document, MongoClient, ObjectId } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { fixtureAppDir, writeProjectManifest } from '../utils/cli-test-helpers';
import {
  engineError,
  type JourneyContext,
  runContractEmit,
  runDbUpdate,
  runDbVerify,
  runMigrate,
  runMigrationPlan,
} from '../utils/journey-test-helpers';
import { writeMongoPslConfig } from '../utils/journey-workspace-helpers';

const STORED_BY_801 = join(import.meta.dirname, '../mongo/stored-times/8.0.1');

const HISTORY = [
  { title: 'with the saved contract', saved: true },
  { title: 'without the saved contract', saved: false },
];

const UP_TO_DATE = 'Confirm the space is up to date';

/** The operations that a command's JSON output names, each once. */
function labelsIn({ stdout }: { readonly stdout: string }): readonly string[] {
  return [
    ...new Set([...stdout.matchAll(/"label":\s*"([^"]*)"/g)].map(([, label]) => String(label))),
  ];
}

const id = (index: number) => new ObjectId(index.toString(16).padStart(24, '0'));

const shop = (index: number, change: Document = {}) => ({
  _id: id(index),
  name: `shop ${index}`,
  opensAt: '09:30:00.000',
  breakAt: null,
  visit: 'PT1H30M',
  calls: ['10:00:00.000', '11:15:00.500'],
  slot: { from: '08:00:00.000', rest: '-P1W2D' },
  ...change,
});

describe('Journeys (MongoDB): fields that hold text in one form', {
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
    for (const dir of created) await rm(dir, { recursive: true, force: true });
    created.clear();
  });

  afterAll(async () => {
    await client?.close();
    await replSet?.stop();
  }, timeouts.spinUpMongoMemoryServer);

  function setupProject(dbName: string): JourneyContext {
    const testDir = join(
      fixtureAppDir,
      `test-mongo-text-forms-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    created.add(testDir);
    const outputDir = join(testDir, 'output');
    mkdirSync(outputDir, { recursive: true });
    writeProjectManifest(testDir);
    const url = new URL(replSet.getUri());
    url.pathname = `/${dbName}`;
    return { testDir, configPath: writeMongoPslConfig(testDir, url.toString()), outputDir };
  }

  const succeeds = async (run: ReturnType<typeof runContractEmit>) => {
    const result = await run;
    expect(result.exitCode, `${result.stdout}${result.stderr}`).toBe(0);
    return result;
  };

  /** A project and its database as 8.0.1 left them, holding `documents`. */
  async function madeBy801(dbName: string, documents: readonly Document[]) {
    const ctx = setupProject(dbName);
    for (const name of ['contract.prisma', 'migrations']) {
      cpSync(join(STORED_BY_801, name), join(ctx.testDir, name), { recursive: true });
    }
    cpSync(join(STORED_BY_801, 'contract.json'), join(ctx.outputDir, 'contract.json'));
    await succeeds(runMigrate(ctx));
    const shops = client.db(dbName).collection('shops');
    await shops.insertMany([...documents]);
    return { ctx, shops };
  }

  const validatorOf = async (dbName: string, collection: string) => {
    const [info] = await client.db(dbName).listCollections({ name: collection }).toArray();
    return info && 'options' in info ? info.options?.['validator'] : undefined;
  };

  describe.each(HISTORY)('the upgrade from 8.0.1, $title', ({ saved }) => {
    async function upgrade(ctx: JourneyContext) {
      if (!saved) rmSync(join(ctx.testDir, 'migrations'), { recursive: true });
      await succeeds(runContractEmit(ctx));
      if (saved) return succeeds(runMigrationPlan(ctx, ['--name', 'forms', '--json']));
      return succeeds(runDbUpdate(ctx, ['--dry-run', '--no-interactive', '--json']));
    }
    const apply = (ctx: JourneyContext) =>
      saved ? runMigrate(ctx, ['--json']) : runDbUpdate(ctx, ['--no-interactive', '--json']);

    it('is one validator update for the collection, when the values fit', async () => {
      const dbName = `text_forms_fits_${saved}`;
      const documents = [shop(1), shop(2, { breakAt: '12:00:00.000', slot: null })];
      const { ctx, shops } = await madeBy801(dbName, documents);

      const planned = await upgrade(ctx);
      expect(labelsIn(planned).filter((label) => label !== UP_TO_DATE)).toEqual([
        expect.stringMatching(/^Update validator on shops /),
      ]);
      await succeeds(apply(ctx));

      expect(await shops.find({}, { sort: { _id: 1 } }).toArray()).toEqual(documents);
      expect((await runDbVerify(ctx)).exitCode).toBe(0);
      await expect(shops.insertOne(shop(3, { opensAt: '09:30' }))).rejects.toMatchObject({
        code: 121,
      });
    });

    it.each([
      {
        place: 'field',
        document: { opensAt: '09:30' },
        named: '"opensAt"',
        repair: { $set: { opensAt: '09:30:00.000' } },
      },
      {
        place: 'list',
        document: { calls: ['10:00:00.000', '09:30'] },
        named: 'an element of the list "calls"',
        repair: { $set: { 'calls.1': '09:30:00.000' } },
      },
      {
        place: 'value object',
        document: { slot: { from: '09:30', rest: null } },
        named: '"slot.from"',
        repair: { $set: { 'slot.from': '09:30:00.000' } },
      },
    ])(
      'stops at another form in a $place, and succeeds once the documents that it names are rewritten',
      async ({ place, document, named, repair }) => {
        const dbName = `text_forms_${place.replace(' ', '_')}_${saved}`;
        const { ctx, shops } = await madeBy801(dbName, [shop(1), shop(2, document)]);
        await upgrade(ctx);
        const before = await validatorOf(dbName, 'shops');

        const stopped = await apply(ctx);
        expect(stopped.exitCode).not.toBe(0);
        const error = engineError(stopped);
        expect(error).toMatchObject({ code: 'MIGRATION.PRECHECK_FAILED' });
        const text = JSON.stringify(error);
        expect(text).toContain(
          JSON.stringify(
            `That document holds a text in ${named} that is not in the form that the field stores, as in "09:30:00.000".`,
          ).slice(1, -1),
        );
        expect(await validatorOf(dbName, 'shops')).toEqual(before);

        const { query } = (error as unknown as { meta: FailedDocuments }).meta
          .documentsFailingValidator;
        const filter = JSON.parse(query.slice(query.indexOf('.find(') + '.find('.length, -1));
        expect((await shops.find(filter).toArray()).map(({ _id }) => _id)).toEqual([id(2)]);
        await shops.updateOne(filter, repair);

        await succeeds(apply(ctx));
        expect((await runDbVerify(ctx)).exitCode).toBe(0);
      },
    );
  });

  describe.each(HISTORY)('a field whose type changes, $title', ({ saved }) => {
    const psl = (type: string) => `// use prisma-8

model Shop {
  id      ObjectId @id @map("_id")
  opensAt ${type}

  @@map("shops")
}
`;
    async function emit(ctx: JourneyContext, type: string) {
      writeFileSync(join(ctx.testDir, 'contract.prisma'), psl(type), 'utf-8');
      await succeeds(runContractEmit(ctx));
    }
    const update = (ctx: JourneyContext) => runDbUpdate(ctx, ['--no-interactive', '--json']);

    it('checks the texts on the way from String to Time, and changes only the validator', async () => {
      const dbName = `text_forms_retype_${saved}`;
      const ctx = setupProject(dbName);
      await emit(ctx, 'String');
      await succeeds(update(ctx));
      const shops = client.db(dbName).collection('shops');
      await shops.insertMany([
        { _id: id(1), opensAt: '09:30:00.000' },
        { _id: id(2), opensAt: 'noon' },
      ]);

      if (!saved) rmSync(join(ctx.testDir, 'migrations'), { recursive: true });
      await emit(ctx, 'Time');
      const stopped = await update(ctx);
      expect(engineError(stopped)).toMatchObject({ code: 'MIGRATION.PRECHECK_FAILED' });
      await shops.updateOne({ _id: id(2) }, { $set: { opensAt: '12:00:00.000' } });
      const toTime = await succeeds(update(ctx));

      if (!saved) rmSync(join(ctx.testDir, 'migrations'), { recursive: true });
      await emit(ctx, 'String');
      const backToString = await succeeds(update(ctx));

      for (const result of [toTime, backToString]) {
        expect(labelsIn(result).filter((label) => label !== UP_TO_DATE)).toEqual([
          'Update validator on shops (changed: opensAt)',
        ]);
      }
      expect(await shops.find({}, { sort: { _id: 1 } }).toArray()).toEqual([
        { _id: id(1), opensAt: '09:30:00.000' },
        { _id: id(2), opensAt: '12:00:00.000' },
      ]);
      expect((await runDbVerify(ctx)).exitCode).toBe(0);
    });
  });
});

interface FailedDocuments {
  readonly documentsFailingValidator: { readonly query: string };
}
