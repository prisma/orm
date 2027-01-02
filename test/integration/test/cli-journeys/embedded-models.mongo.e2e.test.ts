/**
 * The upgrade of a project and database that 8.0.1 made, whose validator lists two variants in the order of the source and accepts no `null` for an embedded model (MongoDB), with the saved contract and without it: alone, together with a change inside an embedded model, and back.
 */

import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  latestMigrationDirName,
  parseJsonOutput,
  runContractEmit,
  runDbUpdate,
  runDbVerify,
  runMigrate,
  runMigrationPlan,
} from '../utils/journey-test-helpers';

const STORED_BY_801 = join(import.meta.dirname, '../mongo/stored-variants/8.0.1');
const CONFIG = join(fixtureAppDir, 'fixtures/mongo-cli-journeys/prisma.config.with-db.ts');

interface SourceChange {
  readonly variants?: string;
  readonly author?: string;
  readonly place?: string;
}

const source = ({
  variants = "Tutorial: { value: 'tutorial' }, Article: { value: 'article' }",
  author = 'name: text',
  place = 'city: text, zip: text.optional()',
}: SourceChange = {}) => `import { defineContract, field, model, rel, type } from '@internal/mongo/contract-builder';

const _id = field.scalar(type.ObjectId());
const text = field.scalar(type.String());

const Post = model('Post', {
  collection: 'posts',
  fields: { _id, kind: text, title: text },
  relations: { author: rel.hasOne('Author'), comments: rel.hasMany('Comment') },
  discriminator: { field: 'kind', variants: { ${variants} } },
});
const Comment = model('Comment', {
  owner: Post,
  fields: { text },
  relations: { place: rel.hasOne('Place') },
});

export const contract = defineContract({
  models: {
    Post,
    Tutorial: model('Tutorial', { base: Post, fields: { level: text } }),
    Article: model('Article', { base: Post, fields: { summary: text.optional() } }),
    Author: model('Author', { owner: Post, fields: { ${author} } }),
    Comment,
    Place: model('Place', { owner: Comment, fields: { ${place} } }),
    Tag: model('Tag', { collection: 'tags', fields: { _id, name: text } }),
  },
});
`;

const SAVED_CONTRACT_CASES = [
  { title: 'with the saved contract', saved: true },
  { title: 'without the saved contract', saved: false },
];

const id = (index: number) => new ObjectId(index.toString(16).padStart(24, '0'));

const ARTICLE = {
  _id: id(1),
  kind: 'article',
  title: 'a',
  author: { name: 'Ada' },
  comments: [{ text: 'b' }, { text: 'c', place: { city: 'Prague', zip: '110 00' } }],
};
const TUTORIAL = { _id: id(2), kind: 'tutorial', title: 'd', level: 'easy' };

const operationsOf = (result: Parameters<typeof parseJsonOutput>[0]) =>
  parseJsonOutput<{ operations: readonly { label: string }[] }>(result).operations.map(
    ({ label }) => label,
  );

describe('Journeys (MongoDB): variants and embedded models that 8.0.1 stored', {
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

  const succeeds = async (run: ReturnType<typeof runContractEmit>) => {
    const result = await run;
    expect(result.exitCode, `${result.stdout}${result.stderr}`).toBe(0);
    return result;
  };

  async function emit(ctx: JourneyContext, change?: SourceChange) {
    writeFileSync(join(ctx.testDir, 'contract.ts'), source(change), 'utf-8');
    await succeeds(runContractEmit(ctx));
  }

  /** A project and its database as 8.0.1 left them, holding `documents`. */
  async function madeBy801(dbName: string, documents: readonly Document[]) {
    const testDir = join(
      fixtureAppDir,
      `test-mongo-embedded-models-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    created.add(testDir);
    const outputDir = join(testDir, 'output');
    mkdirSync(outputDir, { recursive: true });
    writeProjectManifest(testDir);
    const url = new URL(replSet.getUri());
    url.pathname = `/${dbName}`;
    const configPath = join(testDir, 'prisma.config.ts');
    const config = readFileSync(CONFIG, 'utf-8').replace('{{DB_URL}}', () => url.toString());
    writeFileSync(configPath, config, 'utf-8');
    const ctx: JourneyContext = { testDir, configPath, outputDir };
    writeFileSync(join(testDir, 'contract.ts'), source(), 'utf-8');
    cpSync(join(STORED_BY_801, 'migrations'), join(testDir, 'migrations'), { recursive: true });
    cpSync(join(STORED_BY_801, 'contract.json'), join(outputDir, 'contract.json'));
    await succeeds(runMigrate(ctx));
    const posts = client.db(dbName).collection('posts');
    await posts.insertMany([...documents]);
    return { ctx, posts };
  }

  const plan = (ctx: JourneyContext, saved: boolean, statements: readonly string[] = []) =>
    saved
      ? runMigrationPlan(ctx, ['--name', 'next', '--json', ...statements])
      : runDbUpdate(ctx, ['--dry-run', '--no-interactive', '--json', ...statements]);
  const apply = (ctx: JourneyContext, saved: boolean, statements: readonly string[] = []) =>
    saved
      ? runMigrate(ctx, ['--json'])
      : runDbUpdate(ctx, ['--no-interactive', '--json', ...statements]);
  const forget = (ctx: JourneyContext, saved: boolean) => {
    if (!saved) rmSync(join(ctx.testDir, 'migrations'), { recursive: true });
  };
  const stored = (posts: { find(): { sort(by: object): { toArray(): Promise<Document[]> } } }) =>
    posts.find().sort({ _id: 1 }).toArray();

  describe.each(SAVED_CONTRACT_CASES)('the upgrade, $title', ({ saved }) => {
    it('is one validator update, after which nothing is left to do, also with the variants swapped', async () => {
      const documents = [ARTICLE, TUTORIAL];
      const { ctx, posts } = await madeBy801(`embedded_upgrade_${saved}`, documents);
      forget(ctx, saved);
      await emit(ctx);

      expect(operationsOf(await succeeds(plan(ctx, saved)))).toEqual([
        'Update validator on posts (changed: author, comments)',
      ]);
      await succeeds(apply(ctx, saved));

      expect(await stored(posts)).toEqual(documents);
      await succeeds(runDbVerify(ctx));
      await posts.insertOne({ ...TUTORIAL, _id: id(3), author: null, comments: null });
      await expect(
        posts.insertOne({ ...TUTORIAL, _id: id(4), comments: [null] } as Document),
      ).rejects.toMatchObject({ code: 121 });

      const emitted = readFileSync(join(ctx.outputDir, 'contract.json'), 'utf-8');
      await emit(ctx, {
        variants: "Article: { value: 'article' }, Tutorial: { value: 'tutorial' }",
      });
      expect(readFileSync(join(ctx.outputDir, 'contract.json'), 'utf-8')).toBe(emitted);
      await succeeds(runDbVerify(ctx));
      const again = await succeeds(runDbUpdate(ctx, ['--dry-run', '--no-interactive', '--json']));
      expect(operationsOf(again)).toEqual([]);
    });

    it('removes a key inside an embedded model in the same step', async () => {
      const { ctx, posts } = await madeBy801(`embedded_removed_${saved}`, [ARTICLE, TUTORIAL]);
      forget(ctx, saved);
      await emit(ctx, { place: 'city: text' });
      const statements = ['--delete', saved ? 'Place.zip' : 'posts.comments.place.zip'];

      expect(operationsOf(await succeeds(plan(ctx, saved, statements)))).toEqual([
        'Remove key "zip" at path "$[*].place" in field comments of collection posts',
        'Update validator on posts (changed: author, comments)',
      ]);
      await succeeds(apply(ctx, saved, statements));

      expect(await stored(posts)).toEqual([
        { ...ARTICLE, comments: [{ text: 'b' }, { text: 'c', place: { city: 'Prague' } }] },
        TUTORIAL,
      ]);
      await succeeds(runDbVerify(ctx));
    });

    it('names the field inside an embedded model whose type changes in the same step', async () => {
      const documents = [ARTICLE, TUTORIAL];
      const { ctx, posts } = await madeBy801(`embedded_retyped_${saved}`, documents);
      forget(ctx, saved);
      await emit(ctx, { author: 'name: field.scalar(type.Int32())' });
      await succeeds(plan(ctx, saved));

      const error = engineError(await apply(ctx, saved));

      expect(error?.code).toBe('MIGRATION.PRECHECK_FAILED');
      expect(error?.why).toContain(
        'That document holds a value of type string in "author.name", which the new validator does not allow there.',
      );
      expect(await stored(posts)).toEqual(documents);
    });
  });

  it('renames a key inside an embedded model in the step of the upgrade, with the saved contract', async () => {
    const { ctx, posts } = await madeBy801('embedded_renamed', [ARTICLE, TUTORIAL]);
    await emit(ctx, { author: 'fullName: text' });

    expect(
      operationsOf(await succeeds(plan(ctx, true, ['--rename', 'Author.name:Author.fullName']))),
    ).toEqual([
      'Rename key "name" to "fullName" at path "$" in field author of collection posts',
      'Update validator on posts (changed: author, comments)',
    ]);
    await succeeds(apply(ctx, true));

    expect(await stored(posts)).toEqual([{ ...ARTICLE, author: { fullName: 'Ada' } }, TUTORIAL]);
  });

  it('fills a new required field inside an embedded model in the step of the upgrade, with the saved contract', async () => {
    const { ctx, posts } = await madeBy801('embedded_required', [ARTICLE, TUTORIAL]);
    await emit(ctx, { author: 'name: text, email: text' });

    expect(operationsOf(await succeeds(plan(ctx, true)))).toEqual([
      'Fill key "email" at path "$" in field author of collection posts where it is missing or null',
      'Update validator on posts (changed: author, comments)',
    ]);
    await succeeds(apply(ctx, true));

    expect(await stored(posts)).toEqual([
      { ...ARTICLE, author: { name: 'Ada', email: '' } },
      TUTORIAL,
    ]);
  });

  it('names a new required field inside an embedded model in the step of the upgrade, without the saved contract', async () => {
    const documents = [ARTICLE, TUTORIAL];
    const { ctx, posts } = await madeBy801('embedded_required_unsaved', documents);
    forget(ctx, false);
    await emit(ctx, { author: 'name: text, email: text' });

    const error = engineError(await apply(ctx, false));

    expect(error?.code).toBe('MIGRATION.PRECHECK_FAILED');
    expect(error?.why).toContain('That document has no "author.email".');
    expect(await stored(posts)).toEqual(documents);
  });

  it('leaves a stored null alone in later changes inside the embedded model', async () => {
    const { ctx, posts } = await madeBy801('embedded_null_kept', [ARTICLE, TUTORIAL]);
    await emit(ctx);
    await succeeds(plan(ctx, true));
    await succeeds(apply(ctx, true));
    const withNull = [
      { ...TUTORIAL, _id: id(3), author: null, comments: null },
      { ...TUTORIAL, _id: id(4), comments: [{ text: 'e', place: null }] },
    ];
    await posts.insertMany(withNull);

    await emit(ctx, { author: 'fullName: text, email: text', place: 'town: text, country: text' });
    const statements = [
      ...['--rename', 'Author.name:Author.fullName'],
      ...['--rename', 'Place.city:Place.town'],
      ...['--delete', 'Place.zip'],
    ];
    const from = latestMigrationDirName(ctx);
    const planned = await succeeds(
      runMigrationPlan(ctx, ['--name', 'later', '--json', '--from', from, ...statements]),
    );
    expect(operationsOf(planned)).toHaveLength(6);
    await succeeds(apply(ctx, true));

    expect(await stored(posts)).toEqual([
      {
        ...ARTICLE,
        author: { fullName: 'Ada', email: '' },
        comments: [{ text: 'b' }, { text: 'c', place: { town: 'Prague', country: '' } }],
      },
      TUTORIAL,
      ...withNull,
    ]);
  });
});
