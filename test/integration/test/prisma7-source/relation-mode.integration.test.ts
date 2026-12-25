/**
 * A Prisma 7 schema with `relationMode = "prisma"` against the database Prisma 7.10.0 built from it, which has no foreign keys: the contract verifies strictly, a plan to it is empty, its relations work in queries, and Prisma 8 carries out no referential action.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { APP_SPACE_ID, createControlStack } from '@internal/framework-components/control';
import postgresFacade from '@internal/postgres/runtime';
import { contractFromJson } from '@internal/postgres/static';
import { dirname, join } from 'pathe';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createFamilyInstance,
  postgres,
  postgresAdapter,
  postgresDriverDescriptor,
  runSchemaVerify,
  sql,
  timeouts,
  useDevDatabase,
  withClient,
  withDriver,
} from '../family.schema-verify.helpers';
import type { Contract } from '../fixtures/prisma7-source/relation-mode/generated/contract';
import contractJson from '../fixtures/prisma7-source/relation-mode/generated/contract.json' with {
  type: 'json',
};
import { postgresFrameworkComponents } from '../scalar-lists/psl-list-authoring';
import { loadPrisma7Schema } from './load-prisma7-schema';

const fixtureDir = join(
  dirname(fileURLToPath(import.meta.url)),
  '../fixtures/prisma7-source/relation-mode',
);

function connect(url: string) {
  return postgresFacade({
    contract: contractFromJson<Contract>(contractJson),
    url,
    verifyContractSignature: false,
  });
}

/** The example of the `prisma-8` skill, "Deletes and key changes without foreign keys". */
async function deleteUser(db: ReturnType<typeof connect>, id: number): Promise<void> {
  await db.transaction(async (tx) => {
    const { User, Post, Attachment, Comment, Profile } = tx.orm.public;

    if (!(await User.where({ id }).first())) {
      throw new Error(`User ${id} does not exist`);
    }
    if (await Profile.where({ userId: id }).first()) {
      throw new Error(`User ${id} has a profile`);
    }

    const posts = await Post.where({ authorId: id }).select('id').all();
    const postIds = posts.map((post) => post.id);
    await Attachment.where((attachment) => attachment.postId.in(postIds)).deleteAndCount();
    await Post.where({ authorId: id }).deleteAndCount();

    const audits = tx.sql.public.Audit.delete()
      .where((f, fns) => fns.eq(f.userId, id))
      .build();
    await tx.execute(audits);

    await Comment.where({ authorId: id }).updateAndCount({ authorId: null });
    await User.where({ id }).deleteAndCount();
  });
}

async function changeUserId(
  db: ReturnType<typeof connect>,
  from: number,
  to: number,
): Promise<void> {
  await db.transaction(async (tx) => {
    const { User, Post, Comment, Profile } = tx.orm.public;
    await Post.where({ authorId: from }).updateAndCount({ authorId: to });
    await Comment.where({ authorId: from }).updateAndCount({ authorId: to });
    await Profile.where({ userId: from }).updateAndCount({ userId: to });
    const audits = tx.sql.public.Audit.update({ userId: to })
      .where((f, fns) => fns.eq(f.userId, from))
      .build();
    await tx.execute(audits);
    await User.where({ id: from }).updateAndCount({ id: to });
  });
}

describe('a Prisma 7 schema with relationMode = "prisma"', () => {
  const { getConnectionString } = useDevDatabase();
  let db: ReturnType<typeof connect>;

  beforeAll(async () => {
    await withClient(getConnectionString(), (client) =>
      client.query(readFileSync(join(fixtureDir, 'migration.sql'), 'utf8')),
    );
    db = connect(getConnectionString());
  }, timeouts.spinUpPpgDev);

  afterAll(() => db.close());

  beforeEach(() =>
    withClient(getConnectionString(), (client) =>
      client.query(`
        TRUNCATE "User", "Post", "Comment", "Profile", "Tag", "_PostToTag", "Attachment", "Audit";
        INSERT INTO "User" VALUES (1), (2);
        INSERT INTO "Post" VALUES (10, 1), (11, 2);
        INSERT INTO "Comment" VALUES (20, 1), (21, NULL);
        INSERT INTO "Profile" VALUES (30, 1);
        INSERT INTO "Tag" VALUES (40), (41);
        INSERT INTO "_PostToTag" VALUES (10, 40), (10, 41);
        INSERT INTO "Attachment" VALUES (50, 10), (51, 11);
        INSERT INTO "Audit" VALUES (60, 1), (61, 2);
      `),
    ),
  );

  it('verifies strictly with no findings and plans nothing', async () => {
    const contract = await loadPrisma7Schema(join(fixtureDir, 'schema.prisma'));
    const strict = await runSchemaVerify(getConnectionString(), contract, { strict: true });
    expect(strict).toMatchObject({ ok: true, schema: { issues: [] } });

    const planned = await withDriver(getConnectionString(), async (driver) =>
      postgres
        .createPlanner(
          postgresAdapter.create(
            createControlStack({
              family: sql,
              target: postgres,
              adapter: postgresAdapter,
              driver: postgresDriverDescriptor,
              extensions: [],
            }),
          ),
        )
        .plan({
          contract,
          schema: await createFamilyInstance().introspect({ driver, contract }),
          policy: { allowedOperationClasses: ['additive', 'widening', 'destructive'] },
          fromContract: null,
          origin: null,
          statements: [],
          frameworkComponents: postgresFrameworkComponents,
          spaceId: APP_SPACE_ID,
          snapshotsImportPath: '../../snapshots',
        }),
    );
    expect(planned).toMatchObject({ kind: 'success', plan: { operations: [] } });
  });

  it('includes relations from both sides and through the junction', async () => {
    const users = await db.orm.public.User.select('id')
      .include('posts', (post) => post.select('id').orderBy((p) => p.id.asc()))
      .include('comments', (comment) => comment.select('id'))
      .include('profile', (profile) => profile.select('id'))
      .orderBy((user) => user.id.asc())
      .all();
    const posts = await db.orm.public.Post.select('id')
      .include('author', (author) => author.select('id'))
      .include('tags', (tag) => tag.select('id').orderBy((t) => t.id.asc()))
      .orderBy((post) => post.id.asc())
      .all();
    const comments = await db.orm.public.Comment.select('id')
      .include('author', (author) => author.select('id'))
      .orderBy((comment) => comment.id.asc())
      .all();
    const tags = await db.orm.public.Tag.select('id')
      .include('posts', (post) => post.select('id'))
      .orderBy((tag) => tag.id.asc())
      .all();

    expect({ users, posts, comments, tags }).toEqual({
      users: [
        { id: 1, posts: [{ id: 10 }], comments: [{ id: 20 }], profile: { id: 30 } },
        { id: 2, posts: [{ id: 11 }], comments: [], profile: null },
      ],
      posts: [
        { id: 10, author: { id: 1 }, tags: [{ id: 40 }, { id: 41 }] },
        { id: 11, author: { id: 2 }, tags: [] },
      ],
      comments: [
        { id: 20, author: { id: 1 } },
        { id: 21, author: null },
      ],
      tags: [
        { id: 40, posts: [{ id: 10 }] },
        { id: 41, posts: [{ id: 10 }] },
      ],
    });
  });

  it('deletes a parent whatever its actions are, and leaves the rows that point at it', async () => {
    await db.orm.public.User.where({ id: 1 }).deleteFirst();

    const posts = await db.orm.public.Post.select('id', 'authorId')
      .include('author', (author) => author.select('id'))
      .orderBy((post) => post.id.asc())
      .all();
    const comments = await db.orm.public.Comment.select('id', 'authorId')
      .include('author', (author) => author.select('id'))
      .orderBy((comment) => comment.id.asc())
      .all();
    const profiles = await db.orm.public.Profile.select('id', 'userId')
      .include('user', (user) => user.select('id'))
      .all();

    expect({ posts, comments, profiles }).toEqual({
      posts: [
        { id: 10, authorId: 1, author: null },
        { id: 11, authorId: 2, author: { id: 2 } },
      ],
      comments: [
        { id: 20, authorId: 1, author: null },
        { id: 21, authorId: null, author: null },
      ],
      profiles: [{ id: 30, userId: 1, user: null }],
    });
  });

  describe('carrying out the actions in application code', () => {
    async function rowsOf(...tables: readonly string[]): Promise<Record<string, unknown[]>> {
      return withClient(getConnectionString(), async (client) => {
        const rows: Record<string, unknown[]> = {};
        for (const table of tables) {
          rows[table] = (await client.query(`SELECT * FROM "${table}" ORDER BY 1`)).rows;
        }
        return rows;
      });
    }

    it('deletes, clears or leaves the related rows as the schema says', async () => {
      await withClient(getConnectionString(), (client) =>
        client.query('INSERT INTO "Comment" VALUES (22, 2)'),
      );

      await deleteUser(db, 2);

      expect(await rowsOf('User', 'Post', 'Attachment', 'Audit', 'Comment')).toEqual({
        User: [{ id: 1 }],
        Post: [{ id: 10, authorId: 1 }],
        Attachment: [{ id: 50, postId: 10 }],
        Audit: [{ id: 60, userId: 1 }],
        Comment: [
          { id: 20, authorId: 1 },
          { id: 21, authorId: null },
          { id: 22, authorId: null },
        ],
      });
    });

    it('deletes a user who has no related rows', async () => {
      await withClient(getConnectionString(), (client) =>
        client.query('INSERT INTO "User" VALUES (3)'),
      );

      await deleteUser(db, 3);

      expect(await rowsOf('User', 'Attachment')).toEqual({
        User: [{ id: 1 }, { id: 2 }],
        Attachment: [
          { id: 50, postId: 10 },
          { id: 51, postId: 11 },
        ],
      });
    });

    it('changes nothing when a Restrict relation has a row', async () => {
      const tables = ['User', 'Post', 'Attachment', 'Audit', 'Comment', 'Profile'];
      const before = await rowsOf(...tables);

      await expect(deleteUser(db, 1)).rejects.toThrow('User 1 has a profile');

      expect(await rowsOf(...tables)).toEqual(before);
    });

    it('leaves rows that point at a missing user when asked to delete that user', async () => {
      await withClient(getConnectionString(), (client) =>
        client.query('INSERT INTO "Post" VALUES (12, 99)'),
      );

      await expect(deleteUser(db, 99)).rejects.toThrow('User 99 does not exist');

      expect(await rowsOf('Post')).toEqual({
        Post: [
          { id: 10, authorId: 1 },
          { id: 11, authorId: 2 },
          { id: 12, authorId: 99 },
        ],
      });
    });

    it('sets an id with updateAndCount', async () => {
      await changeUserId(db, 1, 9);

      expect(await rowsOf('User', 'Post', 'Comment', 'Profile', 'Audit')).toEqual({
        User: [{ id: 2 }, { id: 9 }],
        Post: [
          { id: 10, authorId: 9 },
          { id: 11, authorId: 2 },
        ],
        Comment: [
          { id: 20, authorId: 9 },
          { id: 21, authorId: null },
        ],
        Profile: [{ id: 30, userId: 9 }],
        Audit: [
          { id: 60, userId: 9 },
          { id: 61, userId: 2 },
        ],
      });
    });
  });
});
