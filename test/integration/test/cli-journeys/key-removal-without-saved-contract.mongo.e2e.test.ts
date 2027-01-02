/**
 * `db update` without a saved copy of the contract the database is at, when a value object of one variant loses a key that another variant's `Json` may hold: the removal is not offered, the document check stops the update, the `$unset` its message advises fixes the documents, and the same command then succeeds. The other variant's documents stay as they are. Once with an optional value object, and once with a list. With two root models in the collection, the removal is offered when both lose the key, and not when one of them is replaced.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { timeouts } from '@repo/test-utils';
import { MongoClient, ObjectId } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { fixtureAppDir, writeProjectManifest } from '../utils/cli-test-helpers';
import {
  engineError,
  type JourneyContext,
  runContractEmit,
  runDbUpdate,
} from '../utils/journey-test-helpers';
import { writeMongoPslConfig } from '../utils/journey-workspace-helpers';

function contractWith(homeType: string, homeMembers: string): string {
  return `// use prisma-8

type Home {
${homeMembers}}

model Task {
  id   ObjectId @id @map("_id")
  kind String
  @@map("tasks")
  @@discriminator(kind)
}

model Bug {
  home ${homeType}
  @@base(Task, "bug")
}

model Story {
  home Json
  @@base(Task, "story")
}
`;
}

function rootModels(homeMembers: string, second: string): string {
  return `// use prisma-8

type Home {
${homeMembers}}

model Order {
  id   ObjectId @id @map("_id")
  home Home
  @@map("papers")
}

${second}
`;
}

const QUOTE = `model Quote {
  id   ObjectId @id @map("_id")
  home Home
  @@map("papers")
}`;

const RECEIPT = `model Receipt {
  id    ObjectId @id @map("_id")
  total String?
  @@map("papers")
}`;

function setupProject(connectionString: string): JourneyContext {
  const testDir = join(
    fixtureAppDir,
    `test-mongo-key-removal-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  const outputDir = join(testDir, 'output');
  mkdirSync(outputDir, { recursive: true });
  writeProjectManifest(testDir);
  return { testDir, configPath: writeMongoPslConfig(testDir, connectionString), outputDir };
}

async function emit(ctx: JourneyContext, psl: string): Promise<void> {
  writeFileSync(join(ctx.testDir, 'contract.prisma'), psl, 'utf-8');
  const emitted = await runContractEmit(ctx);
  expect(emitted.exitCode, emitted.stderr).toBe(0);
}

describe('Journey (MongoDB): a key removal that could reach another variant, without a saved contract', {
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
    for (const dir of created) {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
    created.clear();
  });

  afterAll(async () => {
    await client?.close().catch(() => {});
    await replSet?.stop().catch(() => {});
  }, timeouts.spinUpMongoMemoryServer);

  const place = { street: 's', city: 'c' };

  it.each([
    { name: 'optional', type: 'Home?', home: place, path: 'home.city', fixed: { street: 's' } },
    {
      name: 'list',
      type: 'Home[]',
      home: [place, place],
      path: 'home.$[].city',
      fixed: [{ street: 's' }, { street: 's' }],
    },
  ])('$name value object: the advised update lets the same command succeed', async (shape) => {
    const url = new URL(replSet.getUri());
    url.pathname = `/key_removal_${shape.name}`;
    const db = client.db(`key_removal_${shape.name}`);
    const ctx = setupProject(url.toString());
    created.add(ctx.testDir);

    await emit(ctx, contractWith(shape.type, '  street String\n  city   String\n'));
    const first = await runDbUpdate(ctx, ['--no-interactive']);
    expect(first.exitCode, first.stderr).toBe(0);
    const bug = { _id: new ObjectId(), kind: 'bug', home: shape.home };
    const story = { _id: new ObjectId(), kind: 'story', home: { city: 'keep me', x: 1 } };
    await db.collection('tasks').insertMany([bug, story]);

    await rm(join(ctx.testDir, 'migrations'), { recursive: true });
    await emit(ctx, contractWith(shape.type, '  street String\n'));
    const stopped = await runDbUpdate(ctx, ['--json', '--no-interactive']);
    const { code, why } = engineError(stopped) ?? {};
    expect({ code, why }).toEqual({
      code: 'MIGRATION.PRECHECK_FAILED',
      why: expect.stringMatching(
        /To remove a field, use \{ \$unset: \{ "<field>": "" \} \} in place of \{ \$set: … \}/,
      ),
    });
    const [, id] = /has _id ObjectId\("(\w+)"\)/.exec(why ?? '') ?? [];
    const [, path = ''] =
      /(?:has|\$unset takes it at) "([^"]+)"(?:, a field the new validator does not name|\))/.exec(
        why ?? '',
      ) ?? [];
    expect({ id, path }).toEqual({ id: bug._id.toHexString(), path: shape.path });

    await db.command({
      update: 'tasks',
      updates: [{ q: { _id: new ObjectId(id) }, u: { $unset: { [path]: '' } } }],
      bypassDocumentValidation: true,
    });
    const again = await runDbUpdate(ctx, ['--no-interactive']);
    expect(again.exitCode, again.stderr).toBe(0);
    expect(await db.collection('tasks').find().sort({ kind: 1 }).toArray()).toEqual([
      { ...bug, home: shape.fixed },
      story,
    ]);
  });

  it.each([
    { name: 'both lose the key', second: QUOTE, error: undefined, kept: { street: 's' } },
    {
      name: 'one is replaced by another',
      second: RECEIPT,
      error: 'CLI.CONSENT_UNUSED',
      kept: place,
    },
  ])('two root models, $name: --delete for the key', async ({ second, error, kept }) => {
    const name = `key_removal_roots_${error === undefined ? 'kept' : 'replaced'}`;
    const url = new URL(replSet.getUri());
    url.pathname = `/${name}`;
    const papers = client.db(name).collection('papers');
    const ctx = setupProject(url.toString());
    created.add(ctx.testDir);

    await emit(ctx, rootModels('  street String\n  city   String\n', QUOTE));
    const first = await runDbUpdate(ctx, ['--no-interactive']);
    expect(first.exitCode, first.stderr).toBe(0);
    const ids = [new ObjectId(), new ObjectId()];
    await papers.insertMany(ids.map((_id) => ({ _id, home: place })));

    await rm(join(ctx.testDir, 'migrations'), { recursive: true });
    await emit(ctx, rootModels('  street String\n', second));
    const result = await runDbUpdate(ctx, [
      '--json',
      '--no-interactive',
      '--delete',
      'papers.home.city',
    ]);

    expect({
      error: result.exitCode === 0 ? undefined : engineError(result)?.code,
      papers: await papers.find().toArray(),
    }).toEqual({ error, papers: ids.map((_id) => ({ _id, home: kept })) });
  });
});
