import {
  boolColumn,
  int4Column,
  textColumn,
  timestamptzJsDateColumn,
} from '@internal/adapter-postgres/column-types';
import postgresAdapter from '@internal/adapter-postgres/runtime';
import {
  defineContract,
  field,
  model,
  postgres18,
  postgresDriver,
  rel,
} from '@internal/postgres/contract-builder';
import { all, and, optionalFilters, or, orm } from '@internal/sql-orm-client';
import { createExecutionContext, createSqlExecutionStack } from '@internal/sql-runtime';
import postgresTarget from '@internal/target-postgres/runtime';
import { describe, expect, it } from 'vitest';
import { timeouts, withPushedContractRuntime } from './integration-helpers';

const TagBase = model('Tag', {
  fields: {
    id: field.column(int4Column).id(),
    name: field.column(textColumn),
    kind: field.column(int4Column),
  },
});

const ArticleBase = model('Article', {
  fields: {
    id: field.column(int4Column).id(),
    tenantId: field.column(int4Column),
    status: field.column(textColumn),
    title: field.column(textColumn),
    slug: field.column(textColumn),
    body: field.column(textColumn),
    stock: field.column(int4Column),
    published: field.column(boolColumn),
    authorId: field.column(int4Column).optional(),
    createdAt: field.column(timestamptzJsDateColumn),
  },
});

const ArticleTag = model('ArticleTag', {
  fields: { articleId: field.column(int4Column), tagId: field.column(int4Column) },
  relations: {
    article: rel.belongsTo(ArticleBase, { from: 'articleId', to: 'id' }),
    tag: rel.belongsTo(TagBase, { from: 'tagId', to: 'id' }),
  },
}).attributes(({ fields, constraints }) => ({
  id: constraints.id([fields.articleId, fields.tagId]),
}));

const Comment = model('Comment', {
  fields: {
    id: field.column(int4Column).id(),
    articleId: field.column(int4Column),
    approved: field.column(boolColumn),
  },
  relations: { article: rel.belongsTo(ArticleBase, { from: 'articleId', to: 'id' }) },
}).sql({ table: 'of_comments' });

const contract = defineContract({
  requiredCapabilities: [...postgres18, ...postgresDriver],
  models: {
    Article: ArticleBase.relations({
      comments: rel.hasMany(() => Comment, { by: 'articleId' }),
      tags: rel.manyToMany(() => TagBase, {
        through: () => ArticleTag,
        from: 'articleId',
        to: 'tagId',
      }),
    }).sql({ table: 'of_articles' }),
    Tag: TagBase.sql({ table: 'of_tags' }),
    ArticleTag: ArticleTag.sql({ table: 'of_article_tags' }),
    Comment,
  },
});

const context = createExecutionContext({
  contract,
  stack: createSqlExecutionStack({ target: postgresTarget, adapter: postgresAdapter }),
});

type Runtime = Parameters<Parameters<typeof withPushedContractRuntime>[1]>[0];

const clientOf = (runtime: Runtime) => orm({ runtime, context }).public;
type Client = ReturnType<typeof clientOf>;

/**
 * Article 1 is a draft with no stock and no author, 2 and 3 are live. Article 4 belongs to another tenant. Article 2 has tag ('news', 1), and article 3 has tags ('news', 0) and ('orm', 1).
 */
async function withArticles(use: (db: Client, runtime: Runtime) => Promise<void>): Promise<void> {
  await withPushedContractRuntime(contract, async (runtime) => {
    await runtime.query(`insert into of_articles
      (id, "tenantId", status, title, slug, body, stock, published, "authorId", "createdAt") values
      (1, 7, 'draft', 'Alpha', 'a', 'first zebra', 0, false, null, '2026-01-01T00:00:00Z'),
      (2, 7, 'live', 'Beta', 'b', 'second', 5, true, 1, '2026-02-01T00:00:00Z'),
      (3, 7, 'live', 'Gamma zebra', 'c', 'third', 5, true, 0, '2026-03-01T00:00:00Z'),
      (4, 8, 'live', 'Delta', 'd', 'fourth', 0, false, 1, '2026-04-01T00:00:00Z')`);
    await runtime.query(
      `insert into of_tags (id, name, kind) values (1, 'news', 1), (2, 'news', 0), (3, 'orm', 1)`,
    );
    await runtime.query(
      `insert into of_article_tags ("articleId", "tagId") values (2, 1), (3, 2), (3, 3)`,
    );
    await runtime.query(
      `insert into of_comments (id, "articleId", approved) values (1, 2, true), (2, 2, false)`,
    );
    await use(clientOf(runtime), runtime);
  });
}

async function idsOf(rows: { all(): { toArray(): Promise<{ id: number }[]> } }): Promise<number[]> {
  const found = await rows.all().toArray();
  return found.map(({ id }) => id).sort((left, right) => left - right);
}

const january = new Date('2026-01-15T00:00:00Z');
const february = new Date('2026-02-15T00:00:00Z');

describe('optional filters with with()', { timeout: timeouts.spinUpPpgDev }, () => {
  it('the list endpoint: each filter applies when its value is there, and is left out when it is not', async () => {
    await withArticles(async (db) => {
      const tenantId = 7;
      const list = (input: {
        status?: string | undefined;
        since?: Date | undefined;
        search?: string | undefined;
        tag?: string | undefined;
      }) => {
        const { status, since, search, tag } = input;
        return idsOf(
          db.Article.where({ tenantId })
            .with((q) => status && q.where({ status }))
            .with((q) => since && q.where((a) => a.createdAt.gte(since)))
            .with((q) => search && q.where((a) => a.title.ilike(`%${search}%`)))
            .with((q) => tag && q.where((a) => a.tags.some({ name: tag }))),
        );
      };

      expect(await list({})).toEqual([1, 2, 3]);
      expect(await list({ status: 'live' })).toEqual([2, 3]);
      expect(await list({ status: '' })).toEqual([1, 2, 3]);
      expect(await list({ since: february })).toEqual([3]);
      expect(await list({ search: 'ZEBRA' })).toEqual([3]);
      expect(await list({ tag: 'orm' })).toEqual([3]);
      expect(await list({ status: 'live', since: january, search: 'beta', tag: 'news' })).toEqual([
        2,
      ]);
    });
  });

  it('the same filters read from input.<field>', async () => {
    await withArticles(async (db) => {
      const list = (input: { status?: string; since?: Date }) =>
        idsOf(
          db.Article.with((q) => input.status && q.where({ status: input.status })).with(
            (q) => input.since && q.where({ createdAt: input.since }),
          ),
        );
      expect(await list({})).toEqual([1, 2, 3, 4]);
      expect(await list({ status: 'draft' })).toEqual([1]);
      expect(await list({ since: new Date('2026-03-01T00:00:00Z') })).toEqual([3]);
      const since = (input: { since?: Date }) =>
        db.Article.with(
          // @ts-expect-error TypeScript forgets the check inside the nested function: destructure input first
          (q) => input.since && q.where((a) => a.createdAt.gte(input.since)),
        );
      expect(since).toBeTypeOf('function');
    });
  });

  it('!== undefined keeps 0, false and null as values to filter by', async () => {
    await withArticles(async (db) => {
      const byStock = (stock: number | undefined) =>
        idsOf(db.Article.with((q) => stock !== undefined && q.where({ stock })));
      expect(await byStock(undefined)).toEqual([1, 2, 3, 4]);
      expect(await byStock(0)).toEqual([1, 4]);
      expect(await byStock(5)).toEqual([2, 3]);

      const byPublished = (published: boolean | undefined) =>
        idsOf(db.Article.with((q) => published !== undefined && q.where({ published })));
      expect(await byPublished(undefined)).toEqual([1, 2, 3, 4]);
      expect(await byPublished(false)).toEqual([1, 4]);
      expect(await byPublished(true)).toEqual([2, 3]);

      const byAuthor = (authorId: number | null | undefined) =>
        idsOf(db.Article.with((q) => authorId !== undefined && q.where({ authorId })));
      expect(await byAuthor(undefined)).toEqual([1, 2, 3, 4]);
      expect(await byAuthor(0)).toEqual([3]);
      expect(await byAuthor(null)).toEqual([1]);
    });
  });

  it('optionalFilters applies each value that is set, 0, false, null and an empty string included', async () => {
    await withArticles(async (db) => {
      const list = (input: {
        status?: string | undefined;
        stock?: number | undefined;
        published?: boolean | undefined;
        authorId?: number | null | undefined;
      }) => {
        const { status, stock, published, authorId } = input;
        return idsOf(
          db.Article.where({ tenantId: 7 }).with(
            optionalFilters({ status, stock, published, authorId }),
          ),
        );
      };

      expect(await list({})).toEqual([1, 2, 3]);
      expect(await list({ status: 'live' })).toEqual([2, 3]);
      expect(await list({ status: '' })).toEqual([]);
      expect(await list({ stock: 0 })).toEqual([1]);
      expect(await list({ published: false })).toEqual([1]);
      expect(await list({ authorId: null })).toEqual([1]);
      expect(await list({ status: 'live', published: true, authorId: 0 })).toEqual([3]);
    });
  });

  it('a range, a list and an or inside one filter', async () => {
    await withArticles(async (db) => {
      const range = (since: Date | undefined, until: Date | undefined) =>
        idsOf(
          db.Article.with((q) => since && q.where((a) => a.createdAt.gte(since))).with(
            (q) => until && q.where((a) => a.createdAt.lte(until)),
          ),
        );
      expect(await range(undefined, undefined)).toEqual([1, 2, 3, 4]);
      expect(await range(january, undefined)).toEqual([2, 3, 4]);
      expect(await range(january, february)).toEqual([2]);

      const byStatuses = (statuses: string[] | undefined) =>
        idsOf(db.Article.with((q) => statuses && q.where((a) => a.status.in(statuses))));
      expect(await byStatuses(undefined)).toEqual([1, 2, 3, 4]);
      expect(await byStatuses(['draft'])).toEqual([1]);
      expect(await byStatuses([])).toEqual([]);

      const anywhere = (search: string | undefined) => {
        const pattern = `%${search}%`;
        return idsOf(
          db.Article.with(
            (q) => search && q.where((a) => or(a.title.ilike(pattern), a.body.ilike(pattern))),
          ),
        );
      };
      expect(await anywhere(undefined)).toEqual([1, 2, 3, 4]);
      expect(await anywhere('zebra')).toEqual([1, 3]);
    });
  });

  it('optional parts inside or, and inside a relation filter', async () => {
    await withArticles(async (db) => {
      const titleOrSlug = (title: string | undefined, slug: string | undefined) =>
        idsOf(
          db.Article.with(
            (q) =>
              (title !== undefined || slug !== undefined) &&
              q.where((a) =>
                or(
                  ...(title !== undefined ? [a.title.eq(title)] : []),
                  ...(slug !== undefined ? [a.slug.eq(slug)] : []),
                ),
              ),
          ),
        );
      expect(await titleOrSlug(undefined, undefined)).toEqual([1, 2, 3, 4]);
      expect(await titleOrSlug('Alpha', undefined)).toEqual([1]);
      expect(await titleOrSlug('Alpha', 'b')).toEqual([1, 2]);

      const byTag = (name: string | undefined, kind: number | undefined) =>
        idsOf(
          db.Article.with(
            (q) =>
              (name !== undefined || kind !== undefined) &&
              q.where((a) =>
                a.tags.some((t) =>
                  and(
                    ...(name !== undefined ? [t.name.eq(name)] : []),
                    ...(kind !== undefined ? [t.kind.eq(kind)] : []),
                  ),
                ),
              ),
          ),
        );
      expect(await byTag(undefined, undefined)).toEqual([1, 2, 3, 4]);
      expect(await byTag('news', undefined)).toEqual([2, 3]);
      expect(await byTag('news', 1)).toEqual([2]);
      expect(await byTag(undefined, 0)).toEqual([3]);
    });
  });

  it('a cursor, and the rows of an include', async () => {
    await withArticles(async (db) => {
      const page = (lastId: number | undefined) =>
        idsOf(
          db.Article.orderBy((a) => a.id.asc())
            .with((q) => lastId !== undefined && q.cursor({ id: lastId }))
            .limit(2),
        );
      expect(await page(undefined)).toEqual([1, 2]);
      expect(await page(2)).toEqual([3, 4]);

      const comments = async (approved: boolean | undefined) => {
        const article = await db.Article.where({ id: 2 })
          .include('comments', (c) =>
            c
              .with((q) => approved !== undefined && q.where({ approved }))
              .orderBy((c) => c.id.asc()),
          )
          .first();
        return article?.comments.map(({ id }) => id);
      };
      expect(await comments(undefined)).toEqual([1, 2]);
      expect(await comments(true)).toEqual([1]);
      expect(await comments(false)).toEqual([2]);
    });
  });

  it('null is how to match rows that have no value', async () => {
    await withArticles(async (db) => {
      const byAuthor = (authorId: number | undefined) =>
        idsOf(db.Article.where({ authorId: authorId ?? null }));
      expect(await byAuthor(undefined)).toEqual([1]);
      expect(await byAuthor(1)).toEqual([2, 4]);
    });
  });
});

describe('where(all()) against a database', { timeout: timeouts.spinUpPpgDev }, () => {
  it('updateAll and deleteAll change every row', async () => {
    await withArticles(async (db) => {
      const updated = await db.Comment.where(all()).updateAll({ approved: true }).toArray();
      expect(
        updated.map(({ id, approved }) => ({ id, approved })).sort((a, b) => a.id - b.id),
      ).toEqual([
        { id: 1, approved: true },
        { id: 2, approved: true },
      ]);
      const deleted = await db.Comment.where(all()).deleteAll().toArray();
      expect(deleted).toHaveLength(2);
      expect(await db.Comment.all().toArray()).toEqual([]);
    });
  });

  it('a later filter narrows it, so a bulk write with an optional filter can be written', async () => {
    await withArticles(async (db) => {
      const close = (status: string | undefined) =>
        db.Article.where(all())
          .with((q) => status && q.where({ status }))
          .updateAndCount({ published: false });
      expect(await close('draft')).toBe(1);
      expect(await close(undefined)).toBe(4);
    });
  });

  it('updateFirst and deleteFirst choose from every row', async () => {
    await withArticles(async (db) => {
      const oldest = await db.Comment.where(all())
        .orderBy((c) => c.id.asc())
        .deleteFirst();
      expect(oldest?.id).toBe(1);
      expect(await idsOf(db.Comment)).toEqual([2]);
    });
  });
});

describe('a write whose filter came out empty', { timeout: timeouts.spinUpPpgDev }, () => {
  it('is refused before anything is sent, and changes no row', async () => {
    await withArticles(async (db, runtime) => {
      runtime.resetExecutions();
      const filterBuiltFromRequest: { status?: string } = {};
      const archive = db.Article.where(filterBuiltFromRequest);
      expect(() => archive.deleteAll()).toThrow(
        expect.objectContaining({ code: 'ORM.WHERE_MISSING' }),
      );
      await expect(archive.updateAndCount({ published: false })).rejects.toMatchObject({
        code: 'ORM.WHERE_MISSING',
      });
      await expect(db.Article.where(() => and()).deleteFirst()).rejects.toMatchObject({
        code: 'ORM.WHERE_MISSING',
      });
      expect(runtime.executions).toHaveLength(0);
      expect(await idsOf(db.Article)).toEqual([1, 2, 3, 4]);
    });
  });

  it('nested: deleteAll without where changes every related row; after an empty where it is refused', async () => {
    await withArticles(async (db, runtime) => {
      runtime.resetExecutions();
      await expect(
        db.Article.where({ id: 2 }).updateFirst({
          comments: (comments) => comments.where({}).deleteAll(),
        }),
      ).rejects.toMatchObject({ code: 'ORM.WHERE_MISSING' });
      expect(runtime.executions).toHaveLength(0);
      expect(await idsOf(db.Comment)).toEqual([1, 2]);

      await db.Article.where({ id: 2 }).updateFirst({
        comments: (comments) => comments.deleteAll(),
      });
      expect(await idsOf(db.Comment)).toEqual([]);
    });
  });
});
