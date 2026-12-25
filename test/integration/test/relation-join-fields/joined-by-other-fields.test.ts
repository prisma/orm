/**
 * Relations between two tables that name the fields they join on with `localFields` and `targetFields`: reading, filtering and nested writes join on those fields and not on the primary keys.
 */
import { defineContract, postgres18, postgresDriver } from '@internal/postgres/contract-builder';
import postgres from '@internal/postgres/runtime';
import { createDevDatabase, type DevDatabase, timeouts } from '@repo/test-utils';
import { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

const contract = defineContract(
  { requiredCapabilities: [...postgres18, ...postgresDriver] },
  ({ field, model, rel, type }) => {
    const User = model('User', {
      fields: { id: field.column(type.Int()).id(), email: field.column(type.String()).unique() },
    });
    const Post = model('Post', {
      fields: { id: field.column(type.Int()).id(), authorEmail: field.column(type.String()) },
    });
    const Tag = model('Tag', {
      fields: { id: field.column(type.Int()).id(), slug: field.column(type.String()).unique() },
    });
    const UserTag = model('UserTag', {
      fields: { userEmail: field.column(type.String()), tagSlug: field.column(type.String()) },
    })
      .attributes(({ fields, constraints }) => ({
        id: constraints.id([fields.userEmail, fields.tagSlug]),
      }))
      .sql({ table: 'user_tag' });
    return {
      models: {
        User: User.relations({
          posts: rel.hasMany(Post, { by: 'authorEmail', localFields: 'email' }),
          tags: rel.manyToMany(Tag, {
            through: UserTag,
            from: 'userEmail',
            to: 'tagSlug',
            localFields: 'email',
            targetFields: 'slug',
          }),
        }).sql({ table: 'user' }),
        Post: Post.sql({ table: 'post' }),
        Tag: Tag.sql({ table: 'tag' }),
        UserTag,
      },
    };
  },
);

let database: DevDatabase;
let client: Client;
const connect = () =>
  postgres({ contract, url: database.connectionString, verifyContractSignature: false });
let db: ReturnType<typeof connect>;

beforeAll(async () => {
  database = await createDevDatabase();
  client = new Client({ connectionString: database.connectionString });
  await client.connect();
  await client.query(`
    create table "user" (id int primary key, email text not null unique);
    create table post (id int primary key, "authorEmail" text not null);
    create table tag (id int primary key, slug text not null unique);
    create table user_tag ("userEmail" text not null, "tagSlug" text not null, primary key ("userEmail", "tagSlug"));
  `);
  db = connect();
}, timeouts.spinUpPpgDev);

afterAll(async () => {
  await db?.close();
  await client?.end();
  await database?.close();
}, timeouts.spinUpPpgDev);

beforeEach(async () => {
  await client.query(`
    truncate "user", post, tag, user_tag;
    insert into "user" values (1, 'a@x'), (2, 'b@x');
    insert into post values (10, 'a@x'), (11, 'b@x');
    insert into tag values (20, 'red'), (21, 'blue');
    insert into user_tag values ('a@x', 'red');
  `);
});

const users = () =>
  db.orm.public.User.include('posts', (posts) =>
    posts.select('id').orderBy((post) => post.id.asc()),
  )
    .include('tags', (tags) => tags.select('slug').orderBy((tag) => tag.slug.asc()))
    .orderBy((user) => user.id.asc())
    .all();

it('includes and filters', async () => {
  expect(await users()).toEqual([
    { id: 1, email: 'a@x', posts: [{ id: 10 }], tags: [{ slug: 'red' }] },
    { id: 2, email: 'b@x', posts: [{ id: 11 }], tags: [] },
  ]);
  const tagged = await db.orm.public.User.select('id')
    .where((user) => user.tags.some({ slug: 'red' }))
    .all();
  expect(tagged).toEqual([{ id: 1 }]);
});

it('writes nested rows with the values of those fields', async () => {
  await db.orm.public.User.create({
    id: 3,
    email: 'c@x',
    posts: (posts) => posts.create([{ id: 12 }]),
    tags: (tags) => tags.create([{ id: 22, slug: 'green' }]),
  });
  await db.orm.public.User.where({ id: 2 }).updateFirst({
    tags: (tags) => tags.connect([{ id: 21 }]),
  });
  await db.orm.public.User.where({ id: 1 }).updateFirst({
    tags: (tags) => tags.disconnect([{ slug: 'red' }]),
  });
  expect(await users()).toEqual([
    { id: 1, email: 'a@x', posts: [{ id: 10 }], tags: [] },
    { id: 2, email: 'b@x', posts: [{ id: 11 }], tags: [{ slug: 'blue' }] },
    { id: 3, email: 'c@x', posts: [{ id: 12 }], tags: [{ slug: 'green' }] },
  ]);
});
