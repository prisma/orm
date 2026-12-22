import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { integerNumberColumn, textColumn } from '@internal/adapter-sqlite/column-types';
import {
  defineContract,
  field,
  model,
  rel,
  sqlite3_38,
  sqliteDriver,
} from '@internal/sqlite/contract-builder';
import sqlite from '@internal/sqlite/runtime';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { includeStrategies, withIncludeStrategy } from './helpers';

const UserBase = model('User', {
  fields: {
    id: field.column(integerNumberColumn).id(),
    name: field.column(textColumn),
    legacy: field.column(textColumn).column('Posts'),
  },
}).sql({ table: 'users' });

const Post = model('Post', {
  fields: {
    id: field.column(integerNumberColumn).id(),
    title: field.column(textColumn),
    authorId: field.column(integerNumberColumn).column('author'),
    editorId: field.column(integerNumberColumn).column('Editor'),
  },
  relations: {
    author: rel.belongsTo(UserBase, { from: 'authorId', to: 'id' }),
    editor: rel.belongsTo(UserBase, { from: 'editorId', to: 'id' }),
  },
}).sql({ table: 'posts' });

const User = UserBase.relations({
  posts: rel.hasMany(() => Post, { by: 'authorId' }),
}).sql({ table: 'users' });

const contract = defineContract({
  requiredCapabilities: [...sqlite3_38, ...sqliteDriver],
  models: { User, Post },
});

let directory: string;
let path: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'include-column-name-clash-'));
  path = join(directory, 'test.db');
  const database = new DatabaseSync(path);
  database.exec(`
    create table users (id integer primary key, name text not null, "Posts" text not null);
    create table posts (id integer primary key, title text not null, author integer not null, "Editor" integer not null);
    insert into users values (1, 'Ada', 'old'), (2, 'Bea', 'older');
    insert into posts values (10, 'A', 1, 2);
  `);
  database.close();
});

afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
});

describe.each(includeStrategies)(
  'includes named like a column of the table, on SQLite (%s)',
  (strategy) => {
    const open = () =>
      sqlite({
        contract: withIncludeStrategy(contract, strategy),
        path,
        verifyContractSignature: false,
      });

    it('a read returns each column in its field and the related rows under the relation, also when the names differ only in case', async () => {
      await using db = open();
      const post = { authorId: 1, editorId: 2, author: { name: 'Ada' }, editor: { name: 'Bea' } };

      expect({
        topLevel: await db.orm.Post.select('authorId', 'editorId')
          .include('author', (user) => user.select('name'))
          .include('editor', (user) => user.select('name'))
          .all(),
        nested: await db.orm.User.select('legacy')
          .orderBy((user) => user.id.asc())
          .include('posts', (posts) =>
            posts
              .select('authorId', 'editorId')
              .include('author', (user) => user.select('name'))
              .include('editor', (user) => user.select('name')),
          )
          .all(),
      }).toEqual({
        topLevel: [post],
        nested: [
          { legacy: 'old', posts: [post] },
          { legacy: 'older', posts: [] },
        ],
      });
    });

    it('a write returns each column in its field and the related row under the relation', async () => {
      await using db = open();
      const posts = db.orm.Post.select('authorId', 'editorId')
        .include('author', (user) => user.select('name'))
        .include('editor', (user) => user.select('name'));
      const written = {
        authorId: 2,
        editorId: 1,
        author: { name: 'Bea' },
        editor: { name: 'Ada' },
      };

      expect({
        created: await posts.create({ id: 11, title: 'B', authorId: 2, editorId: 1 }),
        updated: await posts.where({ id: 11 }).updateFirst({ title: 'C' }),
        deleted: await posts.where({ id: 11 }).deleteFirst(),
      }).toEqual({ created: written, updated: written, deleted: written });
    });
  },
);

it('a prepared read returns each column in its field and the related rows under the relation, on SQLite', async () => {
  await using db = sqlite({ contract, path, verifyContractSignature: false });
  const post = { authorId: 1, editorId: 2, author: { name: 'Ada' }, editor: { name: 'Bea' } };
  const prepared = await db.prepare({}, () =>
    db.orm.User.select('legacy')
      .where({ id: 1 })
      .include('posts', (posts) =>
        posts
          .select('authorId', 'editorId')
          .include('author', (user) => user.select('name'))
          .include('editor', (user) => user.select('name')),
      )
      .prepared.all(),
  );

  expect(await prepared.query(await db.connect(), {})).toEqual([{ legacy: 'old', posts: [post] }]);
});
