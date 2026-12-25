import { int4Column, textColumn } from '@internal/adapter-postgres/column-types';
import type { Contract } from '@internal/contract/types';
import {
  autoincrement,
  check,
  defineContract,
  field,
  model,
  postgres18,
  postgresDriver,
  rel,
  sql,
} from '@internal/postgres/contract-builder';
import type { SqlStorage } from '@internal/sql-contract/types';
import { describe, expect, it } from 'vitest';
import { contract as coreSurface } from '../authoring/parity/core-surface/contract';
import { contract as mapAttributes } from '../authoring/parity/map-attributes/contract';
import { contract as nativeEnum } from '../authoring/parity/native-enum/contract';
import { contract as relationBackrelationList } from '../authoring/parity/relation-backrelation-list/contract';
import {
  printAndReadBack,
  printContract,
  serializedWithoutCapabilities,
} from './print-and-read-back';

const Account = model('Account', {
  fields: {
    id: field.column(int4Column).default(autoincrement()).id(),
    email: field.column(textColumn),
  },
}).sql({
  table: 'account',
  checks: [
    check({ expression: sql`length(email) > 0`, name: 'account_email_not_blank' }),
    check({ expression: sql`id > 0`, map: 'account_id_positive' }),
  ],
});

const Session = model('Session', {
  fields: {
    id: field.column(int4Column).default(autoincrement()).id(),
    accountId: field.column(int4Column),
  },
  relations: {
    account: rel.belongsTo(Account, { from: 'accountId', to: 'id' }).sql({
      fk: { onDelete: 'cascade' },
    }),
  },
}).sql(({ cols, constraints }) => ({
  table: 'session',
  indexes: [constraints.index([cols.accountId])],
}));

const checksAndRelations = defineContract({
  requiredCapabilities: [...postgres18, ...postgresDriver],
  models: { Account, Session },
});

const Author = model('Author', {
  fields: { id: field.column(int4Column).default(autoincrement()).id() },
  relations: { articles: rel.hasMany(() => Article, { by: 'authorId' }) },
}).sql({ table: 'author' });

const Article = model('Article', {
  fields: {
    id: field.column(int4Column).default(autoincrement()).id(),
    authorId: field.column(int4Column),
  },
}).sql({ table: 'article' });

const oneSidedRelation = defineContract({
  requiredCapabilities: [...postgres18, ...postgresDriver],
  models: { Author, Article },
});

const cases: ReadonlyArray<{ readonly name: string; readonly contract: Contract<SqlStorage> }> = [
  {
    name: 'checks named by prefix and by exact name, a relation and an index',
    contract: checksAndRelations,
  },
  { name: 'the core surface: named types, enums, defaults, relations', contract: coreSurface },
  { name: 'mapped tables and columns', contract: mapAttributes },
  { name: 'a native enum', contract: nativeEnum },
  { name: 'a relation with a list back-relation', contract: relationBackrelationList },
];

describe('a TypeScript-authored contract printed as PSL reads back as the same contract', () => {
  it.each(cases)('$name', async ({ contract }) => {
    const printed = await printAndReadBack(contract);

    expect(serializedWithoutCapabilities(printed)).toEqual(serializedWithoutCapabilities(contract));
    expect(printed.storage.storageHash).toBe(contract.storage.storageHash);
  });

  it('refuses a hasMany relation when the other model declares no belongsTo', () => {
    expect(() => printContract(oneSidedRelation)).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.PRINT_UNSUPPORTED',
        meta: { model: 'Author', field: 'articles' },
      }),
    );
  });

  it('refuses two sides that join on different fields, because a schema names the fields once', () => {
    const Writer = model('Writer', {
      fields: {
        id: field.column(int4Column).id(),
        number: field.column(int4Column).unique(),
      },
    });
    const Book = model('Book', {
      fields: { id: field.column(int4Column).id(), writerNumber: field.column(int4Column) },
      relations: {
        writer: rel.belongsTo(Writer, { from: 'writerNumber', to: 'number' }).sql({ fk: {} }),
      },
    }).sql({ table: 'book' });
    const contradicting = defineContract({
      requiredCapabilities: [...postgres18, ...postgresDriver],
      models: {
        Writer: Writer.relations({ books: rel.hasMany(Book, { by: 'writerNumber' }) }).sql({
          table: 'writer',
        }),
        Book,
      },
    });
    expect(() => printContract(contradicting)).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.PRINT_UNSUPPORTED',
        message:
          'contract print: relation "Writer.books" joins on "id", but its other side, "Book.writer", joins on "number", so the two cannot be written in Prisma 8 PSL.',
        fix: expect.stringContaining(`Write localFields: 'number' in "Writer.books"`),
        meta: { model: 'Writer', field: 'books' },
      }),
    );
  });
});

describe('a many-to-many relation between two tables, printed as PSL', () => {
  function postsAndTags(
    options: {
      readonly toTag?: 'none' | 'two';
      readonly ownId?: boolean;
      readonly tagKey?: boolean;
      readonly tagBy?: 'id' | 'number';
      readonly pinned?: boolean;
    } = {},
  ) {
    const Post = model('Post', { fields: { id: field.column(int4Column).id() } });
    const tagBy = options.tagBy ?? 'id';
    const tagId = field.column(int4Column);
    const Tag = model('Tag', {
      fields: {
        id: options.tagKey === false ? tagId.unique() : tagId.id(),
        number: field.column(int4Column).unique(),
        pinnedToId: field.column(int4Column),
      },
      relations: options.pinned
        ? { pinnedTo: rel.belongsTo(Post, { from: 'pinnedToId', to: 'id' }).sql({ fk: {} }) }
        : {},
    }).sql({ table: 'tag' });
    const toPost = rel.belongsTo(Post, { from: 'postId', to: 'id' }).sql({ fk: {} });
    const toTag = rel.belongsTo(Tag, { from: 'tagId', to: tagBy }).sql({ fk: {} });
    const PostTag = model('PostTag', {
      fields: {
        id: field.column(int4Column),
        postId: field.column(int4Column),
        tagId: field.column(int4Column),
      },
      relations: {
        post: toPost,
        ...(options.toTag === 'none' ? {} : { tag: toTag }),
        ...(options.toTag === 'two'
          ? { tagAgain: rel.belongsTo(Tag, { from: 'tagId', to: 'id' }) }
          : {}),
      },
    })
      .attributes(({ fields, constraints }) => ({
        id: options.ownId
          ? constraints.id([fields.id])
          : constraints.id([fields.postId, fields.tagId]),
      }))
      .sql({ table: 'post_tag' });
    return defineContract({
      requiredCapabilities: [...postgres18, ...postgresDriver],
      models: {
        Post: Post.relations({
          tags: rel.manyToMany(Tag, {
            through: PostTag,
            from: 'postId',
            to: 'tagId',
            targetFields: tagBy,
          }),
        }).sql({ table: 'post' }),
        Tag,
        PostTag,
      },
    });
  }

  it('has a name when the other model has a relation back of its own', async () => {
    const contract = postsAndTags({ pinned: true });
    expect(printContract(contract).text).toMatch(/tags +Tag\[\] +@relation\(name: "/);
    expect(serializedWithoutCapabilities(await printAndReadBack(contract))).toEqual(
      serializedWithoutCapabilities(contract),
    );
  });

  it('has no name when nothing else could be meant', () => {
    expect(printContract(postsAndTags()).text).not.toContain('@relation(name:');
  });

  it.each([
    [
      'no-relation-to-target',
      { toTag: 'none' },
      'its junction model "PostTag" has no relation to "Tag"',
    ],
    [
      'several-relations-to-target',
      { toTag: 'two' },
      'its junction model "PostTag" has several relations to "Tag" that could each be the other side',
    ],
    [
      'target-without-key',
      { tagKey: false },
      'model "Tag" has no primary key, which its junction model "PostTag" has to refer to',
    ],
    [
      'target-not-by-key',
      { tagBy: 'number' },
      'its junction model "PostTag" refers to other fields of "Tag" than its primary key',
    ],
    [
      'junction-key',
      { ownId: true },
      'the primary key of its junction model "PostTag" is not exactly the fields of the two relations to "Post" and "Tag"',
    ],
  ] as const)('is refused with the reason %s', (reason, options, problem) => {
    expect(() => printContract(postsAndTags(options))).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.PRINT_UNSUPPORTED',
        message: `contract print: many-to-many relation "Post.tags" cannot be written in Prisma 8 PSL, because ${problem}.`,
        meta: { model: 'Post', field: 'tags', reason },
      }),
    );
  });

  it('is refused when it names the fields of the junction in another order than the junction does', () => {
    const Post = model('Post', {
      fields: { site: field.column(int4Column), number: field.column(int4Column) },
    }).attributes(({ fields, constraints }) => ({
      id: constraints.id([fields.site, fields.number]),
    }));
    const Tag = model('Tag', { fields: { id: field.column(int4Column).id() } }).sql({
      table: 'tag',
    });
    const PostTag = model('PostTag', {
      fields: {
        site: field.column(int4Column),
        number: field.column(int4Column),
        tagId: field.column(int4Column),
      },
      relations: {
        post: rel
          .belongsTo(Post, { from: ['site', 'number'], to: ['site', 'number'] })
          .sql({ fk: {} }),
        tag: rel.belongsTo(Tag, { from: 'tagId', to: 'id' }).sql({ fk: {} }),
      },
    })
      .attributes(({ fields, constraints }) => ({
        id: constraints.id([fields.site, fields.number, fields.tagId]),
      }))
      .sql({ table: 'post_tag' });
    const contract = defineContract({
      requiredCapabilities: [...postgres18, ...postgresDriver],
      models: {
        Post: Post.relations({
          tags: rel.manyToMany(Tag, {
            through: PostTag,
            from: ['number', 'site'],
            to: 'tagId',
            localFields: ['number', 'site'],
          }),
        }).sql({ table: 'post' }),
        Tag,
        PostTag,
      },
    });
    expect(() => printContract(contract)).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.PRINT_UNSUPPORTED',
        message: expect.stringContaining('or names them in another order'),
        meta: { model: 'Post', field: 'tags', reason: 'join' },
      }),
    );
  });
});
