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
 * A second schema has ids of several types, optional generated fields and
 * `Unsupported` fields. Its documents come from a run of Prisma 6.19.3. `test/mongo/prisma6-source/ids/ids.test.ts` reads and writes them
 * through the Prisma 8 client. A third schema has lists of ids. Its documents also come from a run of Prisma 6.19.3.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { timeouts } from '@repo/test-utils';
import { BSON, type Db, MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { join } from 'pathe';
import stripAnsi from 'strip-ansi';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import idListsContractJson from '../mongo/prisma6-source/id-lists/_fixture/generated/contract.json' with {
  type: 'json',
};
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
const ID_LISTS_FIXTURE = join(__dirname, '../mongo/prisma6-source/id-lists/_fixture');

async function insertDocuments(db: Db, fixture: string): Promise<void> {
  const documents: Record<string, BSON.Document[]> = BSON.EJSON.parse(
    readFileSync(join(fixture, 'documents.json'), 'utf-8'),
    { relaxed: false },
  );
  for (const [collection, stored] of Object.entries(documents)) {
    await db.collection(collection).insertMany(stored);
  }
}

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
      const start = './schema.prisma:10:3 MongoDB has no foreign keys';
      const relations = [
        'refuse the delete or the change while there are such documents.',
        '  When a document of User is deleted:',
        '    Cascade: Post.author',
        '    NoAction: User.boss',
        '    SetNull by default: Comment.author',
        '  When a document of Post is deleted:',
        '    Restrict by default: Comment.post',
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
            where: { path: './schema.prisma', line: 10 },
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

    it('a schema with id lists, and a relation that never matches, emits with a warning for each, and its database verifies', async () => {
      await client.db(dbName).dropDatabase();
      await insertDocuments(client.db(dbName), ID_LISTS_FIXTURE);
      const ctx = setupPrisma6Project(
        createTempDir,
        buildMongoUri(replSet.getUri(), dbName),
        join(ID_LISTS_FIXTURE, 'schema.prisma'),
      );

      const emit = await runContractEmit(ctx, ['--json']);
      expect(emit.exitCode, `contract emit --json\n${output(emit)}`).toBe(0);
      expect(emit.envelope).toMatchObject({
        ok: true,
        diagnostics: [
          { code: 'PSL.PRISMA6_MONGO_RELATION_TYPES_NEVER_EQUAL', severity: 'warn' },
          { code: 'PSL.PRISMA6_MONGO_REFERENTIAL_ACTIONS_NOT_APPLIED', severity: 'warn' },
          { code: 'PSL.PRISMA6_MONGO_ID_LISTS_NOT_SYNCED', severity: 'warn' },
        ],
      });
      expect(JSON.parse(readFileSync(join(ctx.testDir, 'contract.json'), 'utf-8'))).toEqual(
        idListsContractJson,
      );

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

    describe('with ids of several types, optional generated fields and Unsupported fields', () => {
      const db = () => client.db(dbName);

      beforeEach(async () => {
        await db().dropDatabase();
        await insertDocuments(db(), IDS_FIXTURE);
        await db()
          .collection('Session')
          .createIndex({ token: 1 }, { name: 'Session_token_key', unique: true });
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
    });
  });
});
