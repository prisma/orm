/**
 * The user-facing journey for the Prisma 6 MongoDB contract source: a project
 * whose `prisma.config.ts` points `defineConfig` from the Mongo config entry at
 * `prisma6Schema('./schema.prisma')` runs `contract emit`, `db sign`, and
 * `db verify` through the real command family against a database laid out the
 * way Prisma 6 `db push` lays it out: a collection per model, no validators,
 * and indexes under Prisma 6's names, including a unique and a plain index on
 * the same keys. The contract records those names, so verify reports zero
 * findings in both modes, a name the database changed is drift, and
 * `db init` against an empty database creates each index under its Prisma 6
 * name. An index the contract does not declare is a warning in lenient mode
 * and an issue in strict mode. A schema with `onDelete` and `onUpdate` emits
 * with one warning that lists them.
 *
 * A second schema has an id of each type, optional generated fields and
 * `Unsupported` fields. Its documents are the ones the Prisma 6.19.3 client
 * stored (`projects/mongo-prisma6-reader/prisma6-probe/refusals`), and the
 * Prisma 8 client reads them and creates more.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import mongo from '@internal/mongo/runtime';
import { timeouts } from '@repo/test-utils';
import { BSON, type Db, Decimal128, MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { join } from 'pathe';
import stripAnsi from 'strip-ansi';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Contract as IdsContract } from '../mongo/prisma6-source/ids/_fixture/generated/contract';
import idsContractJson from '../mongo/prisma6-source/ids/_fixture/generated/contract.json' with {
  type: 'json',
};
import { withTempDir, writeProjectManifest } from '../utils/cli-test-helpers';
import {
  engineDiagnosticCodes,
  type JourneyContext,
  runContractEmit,
  runDbInit,
  runDbSign,
  runDbVerify,
} from '../utils/journey-test-helpers';

const JOURNEY_FIXTURES = join(
  __dirname,
  '../fixtures/cli/cli-e2e-test-app/fixtures/mongo-cli-journeys',
);

const IDS_FIXTURE = join(__dirname, '../mongo/prisma6-source/ids/_fixture');

/** Splices the database name into the replica set URI, keeping its query. */
function buildMongoUri(baseUri: string, dbName: string): string {
  const [hostPart, query] = baseUri.split('?');
  const trimmedHost = (hostPart ?? '').replace(/\/?$/, '/');
  return query ? `${trimmedHost}${dbName}?${query}` : `${trimmedHost}${dbName}`;
}

/** What Prisma 6 `db push` creates for `prisma6-schema.prisma`. */
async function pushLikePrisma6(db: Db): Promise<void> {
  await db.createCollection('User');
  await db.collection('User').createIndex({ email: 1 }, { unique: true, name: 'User_email_key' });
  await db.collection('User').createIndex({ email: 1 }, { name: 'User_email_idx' });
  await db.createCollection('Post');
  await db.collection('Post').createIndex({ authorId: 1 }, { name: 'Post_authorId_idx' });
}

function setupPrisma6Project(
  createTempDir: () => string,
  connectionString: string,
  schemaPath = join(JOURNEY_FIXTURES, 'prisma6-schema.prisma'),
): JourneyContext {
  const testDir = createTempDir();
  writeProjectManifest(testDir);
  mkdirSync(join(testDir, 'migrations'), { recursive: true });
  copyFileSync(schemaPath, join(testDir, 'schema.prisma'));
  const config = readFileSync(join(JOURNEY_FIXTURES, 'prisma.config.prisma6.ts'), 'utf-8').replace(
    /\{\{DB_URL\}\}/g,
    () => connectionString,
  );
  const configPath = join(testDir, 'prisma.config.ts');
  writeFileSync(configPath, config, 'utf-8');
  return { testDir, configPath, outputDir: testDir };
}

function output(run: { readonly stdout: string; readonly stderr: string }): string {
  return `${stripAnsi(run.stderr)}\n${stripAnsi(run.stdout)}`;
}

interface EmittedContract {
  readonly domain: {
    readonly namespaces: Record<
      string,
      {
        readonly models: Record<
          string,
          { readonly fields: Record<string, { readonly type: { readonly codecId?: string } }> }
        >;
      }
    >;
  };
  readonly storage: {
    readonly namespaces: Record<
      string,
      { readonly entries: { readonly collection: Record<string, Record<string, unknown>> } }
    >;
  };
  readonly execution: {
    readonly mutations: {
      readonly defaults: readonly {
        readonly ref: { readonly entry: string; readonly field: string };
        readonly onCreate?: unknown;
        readonly onUpdate?: unknown;
      }[];
    };
  };
}

withTempDir(({ createTempDir }) => {
  describe('Journey: Prisma 6 MongoDB schema as the contract source', {
    timeout: timeouts.spinUpMongoMemoryServer,
  }, () => {
    let replSet: MongoMemoryReplSet;
    let client: MongoClient;
    const dbName = 'prisma6_source_journey';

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

    beforeEach(async () => {
      await client.db(dbName).dropDatabase();
      await pushLikePrisma6(client.db(dbName));
    });

    afterAll(async () => {
      await client?.close().catch(() => {});
      await replSet?.stop().catch(() => {});
    }, timeouts.spinUpMongoMemoryServer);

    async function emitAndSign(schemaPath?: string): Promise<JourneyContext> {
      const ctx = setupPrisma6Project(
        createTempDir,
        buildMongoUri(replSet.getUri(), dbName),
        schemaPath,
      );
      const emit = await runContractEmit(ctx, ['--json']);
      expect(emit.exitCode, `contract emit\n${output(emit)}`).toBe(0);
      const sign = await runDbSign(ctx, ['--json']);
      expect(sign.exitCode, `db sign\n${output(sign)}`).toBe(0);
      return ctx;
    }

    it('contract emit, db sign, and db verify succeed against the database Prisma 6 built', async () => {
      const ctx = await emitAndSign();

      const contractJsonPath = join(ctx.testDir, 'contract.json');
      expect(existsSync(contractJsonPath)).toBe(true);
      expect(existsSync(join(ctx.testDir, 'contract.d.ts'))).toBe(true);
      const contract = JSON.parse(readFileSync(contractJsonPath, 'utf-8')) as EmittedContract;
      const collections = contract.storage.namespaces['unbound']?.entries.collection;
      expect(collections).toEqual({
        User: {
          kind: 'mongo-collection',
          indexes: [
            {
              kind: 'mongo-index',
              name: 'User_email_idx',
              keys: [{ field: 'email', direction: 1 }],
            },
            {
              kind: 'mongo-index',
              name: 'User_email_key',
              keys: [{ field: 'email', direction: 1 }],
              unique: true,
            },
          ],
        },
        Post: {
          kind: 'mongo-collection',
          indexes: [
            expect.objectContaining({
              name: 'Post_authorId_idx',
              keys: [{ field: 'authorId', direction: 1 }],
            }),
          ],
        },
      });
      const postFields = contract.domain.namespaces['unbound']?.models['Post']?.fields;
      expect({
        views: postFields?.['views']?.type.codecId,
        likes: postFields?.['likes']?.type.codecId,
        rank: postFields?.['rank']?.type.codecId,
      }).toEqual({ views: 'mongo/int64@1', likes: 'mongo/int64Number@1', rank: 'mongo/int32@1' });
      expect(
        contract.execution.mutations.defaults.map(({ ref, onCreate, onUpdate }) => ({
          field: `${ref.entry}.${ref.field}`,
          onCreate: onCreate !== undefined,
          onUpdate: onUpdate !== undefined,
        })),
      ).toEqual([
        { field: 'Post.createdAt', onCreate: true, onUpdate: false },
        { field: 'Post.updatedAt', onCreate: true, onUpdate: true },
      ]);

      const verify = await runDbVerify(ctx, ['--json']);
      expect(verify.exitCode, `db verify\n${output(verify)}`).toBe(0);
      expect(verify.presented?.data).toMatchObject({
        outcome: 'match',
        mode: 'full',
        strict: false,
        spaces: [{ spaceId: 'app', warnings: [] }],
        unclaimed: [],
      });

      const strictVerify = await runDbVerify(ctx, ['--json', '--strict']);
      expect(strictVerify.exitCode, `db verify --strict\n${output(strictVerify)}`).toBe(0);
      expect(strictVerify.presented?.data).toMatchObject({
        outcome: 'match',
        strict: true,
        spaces: [{ spaceId: 'app', warnings: [] }],
        unclaimed: [],
      });
    });

    it('an index the contract does not declare is a warning, and an issue under --strict', async () => {
      const ctx = await emitAndSign();
      await client
        .db(dbName)
        .collection('User')
        .createIndex({ legacy: 1 }, { unique: true, name: 'User_legacy_key' });

      const verify = await runDbVerify(ctx, ['--json']);
      expect(verify.exitCode, `db verify\n${output(verify)}`).toBe(0);
      expect(verify.presented?.data).toMatchObject({
        outcome: 'match',
        strict: false,
        spaces: [{ spaceId: 'app', warnings: [{ path: ['User', 'index:User_legacy_key'] }] }],
      });

      const strictVerify = await runDbVerify(ctx, ['--json', '--strict']);
      expect(strictVerify.exitCode, `db verify --strict\n${output(strictVerify)}`).toBe(4);
      expect(strictVerify.presented?.data).toMatchObject({
        outcome: 'schema-drift',
        spaces: [{ spaceId: 'app', issues: [{ path: ['User', 'index:User_legacy_key'] }] }],
      });
      expect(engineDiagnosticCodes(strictVerify)).toContain('CONTRACT.SCHEMA_VERIFICATION_FAILED');
    });

    it('an index the database holds under another name than Prisma 6 gave it is drift', async () => {
      const ctx = await emitAndSign();
      const users = client.db(dbName).collection('User');
      await users.dropIndex('User_email_idx');
      await users.createIndex({ email: 1 }, { name: 'email_1' });

      const verify = await runDbVerify(ctx, ['--json']);
      expect(verify.exitCode, `db verify\n${output(verify)}`).toBe(4);
      expect(verify.presented?.data).toMatchObject({
        outcome: 'schema-drift',
        spaces: [{ spaceId: 'app', issues: [{ path: ['User', 'index:User_email_idx'] }] }],
      });
    });

    it('db init against an empty database creates each index under its Prisma 6 name', async () => {
      const ctx = setupPrisma6Project(createTempDir, buildMongoUri(replSet.getUri(), dbName));
      const emit = await runContractEmit(ctx, ['--json']);
      expect(emit.exitCode, `contract emit\n${output(emit)}`).toBe(0);
      await client.db(dbName).dropDatabase();

      const init = await runDbInit(ctx, ['--json']);
      expect(init.exitCode, `db init\n${output(init)}`).toBe(0);
      const names = async (collection: string) =>
        (await client.db(dbName).collection(collection).listIndexes().toArray())
          .map((index) => [index['name'], index['key'], index['unique'] === true])
          .filter(([name]) => name !== '_id_')
          .sort(([a], [b]) => (String(a) < String(b) ? -1 : 1));
      expect({ User: await names('User'), Post: await names('Post') }).toEqual({
        User: [
          ['User_email_idx', { email: 1 }, false],
          ['User_email_key', { email: 1 }, true],
        ],
        Post: [['Post_authorId_idx', { authorId: 1 }, false]],
      });

      const verify = await runDbVerify(ctx, ['--json', '--strict']);
      expect(verify.exitCode, `db verify --strict\n${output(verify)}`).toBe(0);
    });

    it('a schema with onDelete and onUpdate emits with one warning, and its database verifies', async () => {
      const db = client.db(dbName);
      await db.dropDatabase();
      await db.createCollection('User');
      await db
        .collection('User')
        .createIndex({ email: 1 }, { unique: true, name: 'User_email_key' });
      await db.createCollection('Post');
      await db.createCollection('Comment');
      const ctx = setupPrisma6Project(
        createTempDir,
        buildMongoUri(replSet.getUri(), dbName),
        join(JOURNEY_FIXTURES, 'prisma6-referential-actions.prisma'),
      );
      const code = 'PSL.PRISMA6_MONGO_REFERENTIAL_ACTIONS_NOT_APPLIED';
      const start = './schema.prisma:19:3 MongoDB has no foreign keys';
      const relations = [
        'Relations:',
        '  onDelete: Cascade: Post.author',
        '  onDelete: SetNull (the Prisma 6 default): Comment.author',
        '  onDelete: Restrict (the Prisma 6 default): Comment.post',
      ].join('\n');

      const terminalRun = await runContractEmit(ctx);
      expect(terminalRun.exitCode, `contract emit\n${output(terminalRun)}`).toBe(0);
      const terminalText = stripAnsi(terminalRun.stderr);
      expect(terminalText.split(`[${code}]`)).toHaveLength(2);
      expect(terminalText).toContain(`[${code}] ${start}`);
      expect(terminalText).toContain(`${relations}\n`);

      const emit = await runContractEmit(ctx, ['--json']);
      expect(emit.exitCode, `contract emit --json\n${output(emit)}`).toBe(0);
      expect(emit.envelope).toMatchObject({
        ok: true,
        diagnostics: [
          {
            code,
            severity: 'warn',
            summary: expect.stringContaining(relations),
            where: { path: './schema.prisma', line: 19 },
          },
        ],
      });

      const sign = await runDbSign(ctx, ['--json']);
      expect(sign.exitCode, `db sign\n${output(sign)}`).toBe(0);
      const verify = await runDbVerify(ctx, ['--json', '--strict']);
      expect(verify.exitCode, `db verify --strict\n${output(verify)}`).toBe(0);
      expect(verify.presented?.data).toMatchObject({
        outcome: 'match',
        strict: true,
        spaces: [{ spaceId: 'app', warnings: [] }],
        unclaimed: [],
      });
    });

    describe('with ids of every type, optional generated fields and Unsupported fields', () => {
      const db = () => client.db(dbName);
      const orm = () =>
        mongo<IdsContract>({ contractJson: idsContractJson, mongoClient: client, dbName }).orm;

      beforeEach(async () => {
        await db().dropDatabase();
        const documents: Record<string, BSON.Document[]> = BSON.EJSON.parse(
          readFileSync(join(IDS_FIXTURE, 'documents.json'), 'utf-8'),
          { relaxed: false },
        );
        for (const [collection, stored] of Object.entries(documents)) {
          await db().collection(collection).insertMany(stored);
        }
      });

      it('contract emit, db sign, and db verify --strict succeed with no findings', async () => {
        const ctx = await emitAndSign(join(IDS_FIXTURE, 'schema.prisma'));
        expect(JSON.parse(readFileSync(join(ctx.testDir, 'contract.json'), 'utf-8'))).toEqual(
          idsContractJson,
        );

        const verify = await runDbVerify(ctx, ['--json', '--strict']);
        expect(verify.exitCode, `db verify --strict\n${output(verify)}`).toBe(0);
        expect(verify.presented?.data).toMatchObject({
          outcome: 'match',
          strict: true,
          spaces: [{ spaceId: 'app', warnings: [] }],
          unclaimed: [],
        });
      });

      it('the client reads each id the Prisma 6 client stored, and finds a document by it', async () => {
        const o = orm();
        expect({
          StringId: await o.StringId.where({ id: 'a' }).all().toArray(),
          IntId: await o.IntId.where({ id: 1 }).all().toArray(),
          SmallId: await o.SmallId.where({ id: 1 }).all().toArray(),
          BigIntId: await o.BigIntId.where({ id: 9007199254740993n }).all().toArray(),
          DateId: await o.DateId.where({ id: new Date('2020-01-02T03:04:05.678Z') })
            .all()
            .toArray(),
          NowId: await o.NowId.all().toArray(),
          BytesId: await o.BytesId.where({ id: new Uint8Array([97, 98]) })
            .all()
            .toArray(),
          FloatId: await o.FloatId.where({ id: 2 }).all().toArray(),
          BooleanId: await o.BooleanId.where({ id: true }).all().toArray(),
          EnumId: await o.EnumId.where({ id: 'eu' }).all().toArray(),
          CompositeId: await o.CompositeId.all().toArray(),
        }).toEqual({
          StringId: [{ id: 'a', label: 'x' }],
          IntId: [{ id: 1, label: 'x' }],
          SmallId: [{ id: 1, label: 'x' }],
          BigIntId: [{ id: 9007199254740993n, label: 'x' }],
          DateId: [{ id: new Date('2020-01-02T03:04:05.678Z'), label: 'x' }],
          NowId: [{ id: expect.any(Date), label: 'x' }],
          BytesId: [{ id: new Uint8Array([97, 98]), label: 'x' }],
          FloatId: [{ id: 2, label: 'whole' }],
          BooleanId: [{ id: true, label: 'x' }],
          EnumId: [{ id: 'eu', label: 'x' }],
          CompositeId: [{ id: { tenant: 't', number: 1 }, label: 'x' }],
        });
      });

      it('the client creates each id with the BSON type the Prisma 6 client stores', async () => {
        const o = orm();
        await o.StringId.create({ id: 'b', label: 'new' });
        await o.IntId.create({ id: 2, label: 'new' });
        await o.SmallId.create({ id: 2, label: 'new' });
        await o.BigIntId.create({ id: 2n, label: 'new' });
        await o.DateId.create({ id: new Date('2021-01-01T00:00:00.000Z'), label: 'new' });
        await o.NowId.create({ label: 'new' });
        await o.BytesId.create({ id: new Uint8Array([99]), label: 'new' });
        await o.FloatId.create({ id: 3, label: 'new' });
        await o.BooleanId.create({ id: false, label: 'new' });
        await o.EnumId.create({ id: 'US', label: 'new' });
        await o.CompositeId.create({ id: { tenant: 't', number: 2 }, label: 'new' });

        const bsonTypes = async (label: string, collection: string) =>
          (
            await db()
              .collection(collection)
              .aggregate([
                { $match: { label } },
                { $project: { _id: 0, id: { $type: '$_id' }, number: { $type: '$_id.number' } } },
              ])
              .toArray()
          )[0];
        for (const collection of [
          'StringId',
          'IntId',
          'SmallId',
          'BigIntId',
          'DateId',
          'NowId',
          'BytesId',
          'FloatId',
          'BooleanId',
          'EnumId',
          'CompositeId',
        ]) {
          const byPrisma6 = await bsonTypes('x', collection);
          expect(byPrisma6, collection).toBeDefined();
          expect(await bsonTypes('new', collection), collection).toEqual(byPrisma6);
        }
      });

      it('the client reads Unsupported values, and fills optional generated fields', async () => {
        const o = orm();
        const seenAt = new Date(1798109731593);
        expect(await o.Event.where({ name: 'written' }).all().toArray()).toEqual([
          {
            id: expect.any(String),
            name: 'written',
            seenAt,
            changedAt: seenAt,
            legacy: Decimal128.fromString('1.5'),
            parts: [Decimal128.fromString('2.5'), 'text'],
            reading: { label: 'r', raw: Decimal128.fromString('3.5') },
          },
        ]);

        await o.Event.create({
          name: 'new',
          legacy: Decimal128.fromString('4.5'),
          parts: [],
          reading: { label: 'n', raw: null },
        });
        await o.Event.create({ name: 'null', seenAt: null, parts: [] });
        const [created, withNull] = await db()
          .collection('Event')
          .find({ parts: [] })
          .sort({ _id: 1 })
          .toArray();
        expect(created).toMatchObject({
          seenAt: expect.any(Date),
          changedAt: expect.any(Date),
          legacy: Decimal128.fromString('4.5'),
        });
        expect(withNull).toMatchObject({ seenAt: null, changedAt: expect.any(Date) });

        await o.Event.where({ name: 'written' }).updateFirst({ name: 'renamed' });
        const [updated] = await db().collection('Event').find({ name: 'renamed' }).toArray();
        expect(updated).toMatchObject({ seenAt, legacy: Decimal128.fromString('1.5') });
        expect(updated?.['changedAt'].getTime()).toBeGreaterThan(seenAt.getTime());
      });
    });
  });
});
