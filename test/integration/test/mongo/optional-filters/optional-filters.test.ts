import { all, type MongoCollection } from '@internal/mongo-orm';
import { MongoFieldFilter, MongoOrExpr } from '@internal/mongo-query-ast/execution';
import { describe, expect, it } from 'vitest';
import { timeouts, withMongoPort } from '../../_harness/mongo';
import type { Contract } from './_fixture/generated/contract';
import contractJson from './_fixture/generated/contract.json' with { type: 'json' };

type Articles = MongoCollection<Contract, 'Article'>;

interface Input {
  readonly status?: string | undefined;
  readonly authorId?: number | undefined;
  readonly published?: boolean | undefined;
  readonly since?: Date | undefined;
  readonly until?: Date | undefined;
  readonly statuses?: string[] | undefined;
  readonly tag?: string | undefined;
  readonly title?: string | undefined;
  readonly slug?: string | undefined;
}

const january = new Date('2026-01-01T00:00:00Z');
const march = new Date('2026-03-01T00:00:00Z');

const documents = [
  {
    title: 'a',
    slug: 'sa',
    tenantId: 1,
    status: 'draft',
    stock: 0,
    published: false,
    authorId: 0,
    createdAt: january,
    tags: ['x'],
  },
  {
    title: 'b',
    slug: 'sb',
    tenantId: 1,
    status: 'live',
    stock: 3,
    published: true,
    authorId: 7,
    createdAt: march,
    tags: ['y'],
  },
  {
    title: 'c',
    slug: 'sc',
    tenantId: 1,
    status: 'live',
    stock: 1,
    published: true,
    createdAt: march,
    tags: [],
  },
  {
    title: 'other tenant',
    slug: 'so',
    tenantId: 2,
    status: 'live',
    stock: 1,
    published: false,
    authorId: 0,
    createdAt: january,
    tags: ['x'],
  },
];

/** The skill page's forms, with each value destructured first. */
function destructured(articles: Articles, input: Input): Articles {
  const { status, authorId, published, since, until, statuses, tag, title, slug } = input;
  return articles
    .where({ tenantId: 1 })
    .with((q) => status !== undefined && q.where({ status }))
    .with((q) => authorId !== undefined && q.where({ authorId }))
    .with((q) => published !== undefined && q.where({ published }))
    .with((q) => since && q.where(MongoFieldFilter.gte('createdAt', since)))
    .with((q) => until && q.where(MongoFieldFilter.lte('createdAt', until)))
    .with((q) => statuses && q.where(MongoFieldFilter.in('status', statuses)))
    .with((q) => tag && q.where({ tags: tag }))
    .with(
      (q) =>
        (title !== undefined || slug !== undefined) &&
        q.where(
          MongoOrExpr.of([
            ...(title !== undefined ? [MongoFieldFilter.eq('title', title)] : []),
            ...(slug !== undefined ? [MongoFieldFilter.eq('slug', slug)] : []),
          ]),
        ),
    );
}

/** The same table written with `input.<field>`, which TypeScript narrows too, because MongoDB filters are not callbacks. */
function fromInput(articles: Articles, input: Input): Articles {
  return articles
    .where({ tenantId: 1 })
    .with((q) => input.status !== undefined && q.where({ status: input.status }))
    .with((q) => input.authorId !== undefined && q.where({ authorId: input.authorId }))
    .with((q) => input.published !== undefined && q.where({ published: input.published }))
    .with((q) => input.since && q.where(MongoFieldFilter.gte('createdAt', input.since)))
    .with((q) => input.until && q.where(MongoFieldFilter.lte('createdAt', input.until)))
    .with((q) => input.statuses && q.where(MongoFieldFilter.in('status', input.statuses)))
    .with((q) => input.tag && q.where({ tags: input.tag }))
    .with(
      (q) =>
        (input.title !== undefined || input.slug !== undefined) &&
        q.where(
          MongoOrExpr.of([
            ...(input.title !== undefined ? [MongoFieldFilter.eq('title', input.title)] : []),
            ...(input.slug !== undefined ? [MongoFieldFilter.eq('slug', input.slug)] : []),
          ]),
        ),
    );
}

/** The short form the skill page gives for text where a blank means no filter. */
function shortForm(articles: Articles, input: Input): Articles {
  const { status } = input;
  return articles.where({ tenantId: 1 }).with((q) => status && q.where({ status }));
}

const cases: ReadonlyArray<{ readonly input: Input; readonly titles: readonly string[] }> = [
  { input: {}, titles: ['a', 'b', 'c'] },
  { input: { status: 'live' }, titles: ['b', 'c'] },
  { input: { status: '' }, titles: [] },
  { input: { authorId: 0 }, titles: ['a'] },
  { input: { authorId: 7 }, titles: ['b'] },
  { input: { published: false }, titles: ['a'] },
  { input: { published: true }, titles: ['b', 'c'] },
  { input: { since: march }, titles: ['b', 'c'] },
  { input: { until: january }, titles: ['a'] },
  { input: { since: january, until: january }, titles: ['a'] },
  { input: { title: 'a', slug: 'sc' }, titles: ['a', 'c'] },
  { input: { slug: 'sb' }, titles: ['b'] },
  { input: { statuses: ['draft'] }, titles: ['a'] },
  { input: { tag: 'x' }, titles: ['a'] },
  { input: { status: 'live', published: true, authorId: 7 }, titles: ['b'] },
];

describe('optional filters on the MongoDB ORM', () => {
  it(
    'filter on each value that is set, including false and 0, and skip each that is undefined',
    () =>
      withMongoPort<Contract>({ contractJson }, async ({ db, mongoDb }) => {
        await mongoDb.collection('articles').insertMany(documents.map((d) => ({ ...d })));

        const titlesOf = async (articles: Articles) =>
          (await articles.select('title').orderBy({ title: 1 }).all()).map((row) => row.title);

        for (const { input, titles } of cases) {
          expect({ input, titles: await titlesOf(destructured(db.articles, input)) }).toEqual({
            input,
            titles,
          });
          expect({ input, titles: await titlesOf(fromInput(db.articles, input)) }).toEqual({
            input,
            titles,
          });
        }
        expect(await titlesOf(shortForm(db.articles, { status: '' }))).toEqual(['a', 'b', 'c']);
        expect(await titlesOf(shortForm(db.articles, { status: 'draft' }))).toEqual(['a']);
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'refuses a filter value that is undefined, and a bulk write whose only filter was skipped',
    () =>
      withMongoPort<Contract>({ contractJson }, async ({ db, mongoDb }) => {
        await mongoDb.collection('articles').insertMany(documents.map((d) => ({ ...d })));
        const status = undefined as string | undefined;

        expect(() =>
          db.articles.where({ tenantId: 1, ...({ status } as { status?: string }) }),
        ).toThrow(expect.objectContaining({ code: 'ORM.ARGUMENT_INVALID' }));
        await expect(
          db.articles.with((q) => status && q.where({ status })).deleteAndCount(),
        ).rejects.toMatchObject({ code: 'ORM.WHERE_MISSING' });
        expect(await mongoDb.collection('articles').countDocuments()).toBe(documents.length);
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'changes every document after where(all())',
    () =>
      withMongoPort<Contract>({ contractJson }, async ({ db, mongoDb }) => {
        await mongoDb.collection('articles').insertMany(documents.map((d) => ({ ...d })));

        expect(await db.articles.where(all()).updateAndCount({ stock: 9 })).toBe(documents.length);
        expect(
          (await db.articles.where(all()).updateAll({ status: 'archived' }).toArray()).length,
        ).toBe(documents.length);
        expect(
          await mongoDb.collection('articles').countDocuments({ stock: 9, status: 'archived' }),
        ).toBe(documents.length);

        expect((await db.articles.where(all()).deleteAll().toArray()).length).toBe(
          documents.length,
        );
        expect(await mongoDb.collection('articles').countDocuments()).toBe(0);
      }),
    timeouts.spinUpMongoMemoryServer,
  );
});
