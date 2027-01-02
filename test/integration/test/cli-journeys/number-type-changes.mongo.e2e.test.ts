/**
 * A number field whose type changes (MongoDB), when other programs have written its numbers in several BSON types.
 *
 * `db update` casts every value that the old validator accepted, in a plain field, in an optional one, in a list and in a list with nullable elements. Each number gives the result that the same number gives in the type that Prisma writes. Once with a saved copy of the contract the database is at, and once without.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { timeouts } from '@repo/test-utils';
import { Decimal128, Double, Int32, Long, MongoClient, ObjectId } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { fixtureAppDir, writeProjectManifest } from '../utils/cli-test-helpers';
import {
  engineError,
  type JourneyContext,
  runContractEmit,
  runDbUpdate,
  runDbVerify,
} from '../utils/journey-test-helpers';
import { writeMongoPslConfig } from '../utils/journey-workspace-helpers';

const FIELDS = ['one', 'maybe', 'list', 'gaps'] as const;

const itemsPsl = (type: string) => `// use prisma-8

model Item {
  id    ObjectId @id @map("_id")
  one   ${type}
  maybe ${type}?
  list  ${type}[]
  gaps  ${type}?[]

  @@map("items")
}
`;

const inEach = (number: number) => [new Int32(number), Long.fromNumber(number), new Double(number)];
const MAX_INT = 2147483647;
const MAX_SAFE = Number.MAX_SAFE_INTEGER;
const above = (number: number) => [Long.fromNumber(number), new Double(number)];

interface Change {
  readonly from: string;
  readonly to: string;
  /** Whether the plan asks before it casts. */
  readonly asks: boolean;
  readonly values: readonly (readonly [stored: readonly unknown[], result: unknown])[];
}

const CHANGES: readonly Change[] = [
  {
    from: 'Float',
    to: 'String',
    asks: true,
    values: [
      [inEach(5), '5'],
      [[new Double(2.5)], '2.5'],
    ],
  },
  {
    from: 'BigInt',
    to: 'Int',
    asks: true,
    values: [
      [inEach(5), new Int32(5)],
      [inEach(MAX_INT), new Int32(MAX_INT)],
    ],
  },
  {
    from: 'Int',
    to: 'BigInt',
    asks: false,
    values: [
      [inEach(5), Long.fromNumber(5)],
      [inEach(MAX_INT), Long.fromNumber(MAX_INT)],
    ],
  },
  {
    from: 'BigInt',
    to: 'Decimal',
    asks: false,
    values: [
      [above(MAX_SAFE), Decimal128.fromString('9007199254740991')],
      [above(3_000_000_000), Decimal128.fromString('3000000000')],
    ],
  },
  {
    from: 'BigInt',
    to: 'String',
    asks: true,
    values: [
      [above(MAX_SAFE), '9007199254740991'],
      [above(3_000_000_000), '3000000000'],
    ],
  },
];

describe('Journeys (MongoDB): a number field whose type changes', {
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

  function setupProject(dbName: string): JourneyContext {
    const testDir = join(
      fixtureAppDir,
      `test-mongo-number-types-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    created.add(testDir);
    const outputDir = join(testDir, 'output');
    mkdirSync(outputDir, { recursive: true });
    writeProjectManifest(testDir);
    const url = new URL(replSet.getUri());
    url.pathname = `/${dbName}`;
    return { testDir, configPath: writeMongoPslConfig(testDir, url.toString()), outputDir };
  }

  async function emit(ctx: JourneyContext, psl: string): Promise<void> {
    writeFileSync(join(ctx.testDir, 'contract.prisma'), psl, 'utf-8');
    const emitted = await runContractEmit(ctx);
    expect(emitted.exitCode, emitted.stderr).toBe(0);
  }

  it.each(
    CHANGES.flatMap((change) => [
      { ...change, saved: true },
      { ...change, saved: false },
    ]),
  )(
    'casts $from to $to, with a saved contract: $saved',
    async ({ from, to, asks, values, saved }) => {
      const dbName = `number_types_${from}_${to}_${saved ? 'saved' : 'unsaved'}`;
      const ctx = setupProject(dbName);
      await emit(ctx, itemsPsl(from));
      const first = await runDbUpdate(ctx, ['--no-interactive']);
      expect(first.exitCode, first.stderr).toBe(0);

      const stored = values.flatMap(([numbers, result]) =>
        numbers.map((number) => ({ number, result })),
      );
      const documentOf = (value: unknown, index: number) => ({
        _id: new ObjectId((index + 1).toString(16).padStart(24, '0')),
        one: value,
        maybe: value,
        list: [value, value],
        gaps: [null, value],
      });
      const items = client.db(dbName).collection('items');
      await items.insertMany(stored.map(({ number }, index) => documentOf(number, index)));

      if (!saved) await rm(join(ctx.testDir, 'migrations'), { recursive: true });
      await emit(ctx, itemsPsl(to));
      const statements = FIELDS.map((field) => `${saved ? 'Item' : 'items'}.${field}`);
      if (asks) {
        const asked = await runDbUpdate(ctx, ['--no-interactive', '--json']);
        expect(asked.exitCode).toBe(2);
        const actions = JSON.stringify(engineError(asked)?.nextActions ?? []);
        expect(statements.filter((name) => !actions.includes(`--delete ${name}`))).toEqual([]);
      }
      const updated = await runDbUpdate(ctx, [
        '--no-interactive',
        ...(asks ? statements.flatMap((name) => ['--delete', name]) : []),
      ]);
      expect(updated.exitCode, `${updated.stdout}${updated.stderr}`).toBe(0);

      expect(await items.find({}, { sort: { _id: 1 }, promoteValues: false }).toArray()).toEqual(
        stored.map(({ result }, index) => documentOf(result, index)),
      );
      expect((await runDbVerify(ctx)).exitCode).toBe(0);
    },
  );

  it.each(['BigInt', 'Float'])('migrates a collection whose _id is a %s', async (type) => {
    const dbName = `number_ids_${type}`;
    const ctx = setupProject(dbName);
    const psl = (field: string) => `// use prisma-8

model Item {
  id ${type} @id @map("_id")
${field}
  @@map("items")
}
`;
    await emit(ctx, psl(''));
    const first = await runDbUpdate(ctx, ['--no-interactive']);
    expect(first.exitCode, first.stderr).toBe(0);
    const items = client.db(dbName).collection<{ _id: unknown }>('items');
    const ids = [new Int32(1), Long.fromNumber(2), new Double(3)];
    await items.insertMany(ids.map((_id) => ({ _id })));

    await emit(ctx, psl('  note String?\n'));
    const second = await runDbUpdate(ctx, ['--no-interactive']);
    expect(second.exitCode, second.stderr).toBe(0);
    expect(await items.find({}, { sort: { _id: 1 }, promoteValues: false }).toArray()).toEqual(
      ids.map((_id) => ({ _id })),
    );
    expect((await runDbVerify(ctx)).exitCode).toBe(0);
  });
});
