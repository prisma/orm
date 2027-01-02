import { readFileSync } from 'node:fs';
import { MongoFieldFilter } from '@internal/mongo-query-ast/execution';
import { timeouts } from '@repo/test-utils';
import { BSON } from 'mongodb';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { type MongoPortContext, withMongoPort } from '../../../_harness/mongo';
import type { Contract } from './_fixture/generated/contract';
import contractJson from './_fixture/generated/contract.json' with { type: 'json' };

/** The documents the Prisma 6.19.3 client stored. `id-lists` holds the run for the lists, in `projects/mongo-prisma6-reader/prisma6-probe`. */
const documents: Record<string, BSON.Document[]> = BSON.EJSON.parse(
  readFileSync(join(__dirname, '_fixture/documents.json'), 'utf-8'),
  { relaxed: false },
);

function withPrisma6Documents(
  run: (context: MongoPortContext<Contract>) => Promise<void>,
): Promise<void> {
  return withMongoPort<Contract>({ contractJson }, async (context) => {
    for (const [collection, stored] of Object.entries(documents)) {
      await context.mongoDb.collection(collection).insertMany(stored);
    }
    await run(context);
  });
}

function byKey<Row>(
  rows: readonly Row[],
  key: (row: Row) => string,
  related: (row: Row) => readonly string[],
): Record<string, readonly string[]> {
  return Object.fromEntries(rows.map((row) => [key(row), [...related(row)].sort()]));
}

describe('relations over the id lists the Prisma 6 client stored', () => {
  it('has a document of each kind', () => {
    const [two, dangling, empty, noKey] = documents['Post'] ?? [];
    expect(two?.['tagIDs']).toHaveLength(2);
    expect(dangling?.['tagIDs']).toHaveLength(2);
    expect(empty?.['tagIDs']).toEqual([]);
    expect(noKey).not.toHaveProperty('tagIDs');
    expect(documents['Tag']).toHaveLength(2);
  });

  it(
    'include loads them from both sides, without an id whose document is gone',
    () =>
      withPrisma6Documents(async ({ db }) => {
        const posts = await db.Post.include('tags').all();
        const tags = await db.Tag.include('posts').all();

        expect(
          byKey(
            posts,
            (post) => post.title,
            (post) => post.tags.map(({ name }) => name),
          ),
        ).toEqual({ two: ['a', 'b'], dangling: ['b'], empty: [], 'no key': [] });
        expect(
          byKey(
            tags,
            (tag) => tag.name,
            (tag) => tag.posts.map(({ title }) => title),
          ),
        ).toEqual({ a: ['two'], b: ['dangling', 'two'] });
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'include loads both directions of a self-relation',
    () =>
      withPrisma6Documents(async ({ db }) => {
        const people = await db.Person.include('following').include('followers').all();

        expect(
          byKey(
            people,
            ({ id }) => id,
            ({ following }) => following.map(({ id }) => id),
          ),
        ).toEqual({ ann: ['bob', 'cat'], bob: ['ann'], cat: [] });
        expect(
          byKey(
            people,
            ({ id }) => id,
            ({ followers }) => followers.map(({ id }) => id),
          ),
        ).toEqual({ ann: ['bob'], bob: ['ann'], cat: ['ann'] });
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'a link written to both lists is loaded from both sides, and one written to a single list from that side only',
    () =>
      withPrisma6Documents(async ({ db }) => {
        const post = await db.Post.where({ title: 'no key' }).first();
        const [a, b] = await db.Tag.orderBy({ name: 1 }).all();
        if (post === null || a === undefined || b === undefined) throw new Error('no documents');

        await db.Post.where({ id: post.id }).updateFirst((p) => [p.tagIDs.addToSet(a.id)]);
        await db.Tag.where({ id: a.id }).updateFirst((t) => [t.postIDs.addToSet(post.id)]);
        await db.Post.where({ id: post.id }).updateFirst((p) => [p.tagIDs.addToSet(b.id)]);

        const read = await db.Post.where({ id: post.id }).include('tags').first();
        expect(read?.tags.map(({ name }) => name).sort()).toEqual(['a', 'b']);
        const tags = await db.Tag.include('posts').all();
        expect(
          byKey(
            tags,
            (tag) => tag.name,
            (tag) => tag.posts.map(({ title }) => title),
          ),
        ).toEqual({ a: ['no key', 'two'], b: ['dangling', 'two'] });

        await db.Post.where({ tagIDs: a.id }).updateAndCount((p) => [p.tagIDs.pull(a.id)]);
        expect(await db.Post.where({ tagIDs: a.id }).all()).toEqual([]);
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'the queries the warning gives load a relation the contract leaves out',
    () =>
      withPrisma6Documents(async ({ db }) => {
        const game = await db.Game.where({ id: 1 }).first();
        if (game === null || game.levelId === null) throw new Error('no game with a level');

        const level = await db.Level.where({ id: game.levelId }).first();
        expect(level?.name).toBe('one');
        expect(await db.Game.where({ levelId: level?.id ?? '' }).all()).toEqual([
          { id: 1, levelId: game.levelId },
        ]);
        await expect(db.Level.where({ id: 'not an ObjectId' }).first()).rejects.toThrow();
        const levelsOf = (keys: readonly string[]) =>
          db.Level.where(MongoFieldFilter.in('id', keys)).all().toArray();
        expect(await levelsOf([game.levelId])).toEqual([level]);
        await expect(levelsOf([game.levelId, 'not an ObjectId'])).rejects.toThrow();

        const part = await db.Part.where({ id: 1 }).first();
        if (part === null) throw new Error('no part');
        const blob = await db.Blob.where({
          id: Buffer.from(part.blobId).toString('hex'),
        }).first();
        if (blob === null) throw new Error('no blob');
        expect(
          await db.Part.where({ blobId: Buffer.from(blob.id, 'hex') })
            .all()
            .toArray(),
        ).toEqual([part]);
      }),
    timeouts.spinUpMongoMemoryServer,
  );
});
