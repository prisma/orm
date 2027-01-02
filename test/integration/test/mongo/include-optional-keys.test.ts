import { MongoContractSerializer } from '@internal/family-mongo/ir';
import { defineContract, field, model, rel, type } from '@internal/mongo/contract-builder';
import type { Db } from 'mongodb';
import { Long } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { timeouts, withMongoPort } from '../_harness/mongo';

const Topic = model('Topic', {
  collection: 'topics',
  fields: {
    id: field.scalar(type.String()).mongo({ field: '_id' }),
    code: field.scalar(type.String()).optional(),
    number: field.scalar(type.Int64BigInt()).optional(),
  },
  relations: {
    articlesById: rel.hasMany('Article', { from: 'id', to: 'topicIds' }),
    articlesByCode: rel.hasMany('Article', { from: 'code', to: 'topicCodes' }),
    articlesByNumber: rel.hasMany('Article', { from: 'number', to: 'topicNumbers' }),
    leads: rel.hasMany('Article', { from: 'code', to: 'leadCode' }),
    oneLead: rel.hasOne('Article', { from: 'code', to: 'leadCode' }),
  },
});

const Article = model('Article', {
  collection: 'articles',
  fields: {
    id: field.scalar(type.String()).mongo({ field: '_id' }),
    topicIds: field.scalar(type.String()).many().optional(),
    topicCodes: field.scalar(type.String()).many().optional(),
    topicNumbers: field.scalar(type.Int32()).many().optional(),
    leadCode: field.scalar(type.String()).optional(),
  },
  relations: {
    topicsById: rel.hasMany('Topic', { from: 'topicIds', to: 'id' }),
    topicsByCode: rel.hasMany('Topic', { from: 'topicCodes', to: 'code' }),
    topicsByNumber: rel.hasMany('Topic', { from: 'topicNumbers', to: 'number' }),
    lead: rel.belongsTo('Topic', { from: 'leadCode', to: 'code', optional: true }),
  },
});

const contract = defineContract({ models: { Article, Topic } });
type Contract = typeof contract;
const contractJson = new MongoContractSerializer().serializeContract(contract);

type Document = { readonly _id: string } & Record<string, unknown>;

/** Sorted by id, the documents without a key come first. So `limit(2)` returns only those, and the test fails if they match anything or appear twice. */
async function insertDocuments(mongoDb: Db): Promise<void> {
  await mongoDb.collection<Document>('articles').insertMany([
    { _id: 'a-missing' },
    { _id: 'b-null', topicIds: null, topicCodes: null, topicNumbers: null, leadCode: null },
    { _id: 'c-empty', topicIds: [], topicCodes: [], topicNumbers: [] },
    {
      _id: 'd-keys',
      topicIds: ['z-key', 'gone'],
      topicCodes: ['x', 'gone'],
      topicNumbers: [1, 7],
      leadCode: 'x',
    },
  ]);
  await mongoDb
    .collection<Document>('topics')
    .insertMany([
      { _id: 'm-missing' },
      { _id: 'n-null', code: null, number: null },
      { _id: 'z-key', code: 'x', number: Long.fromNumber(1) },
    ]);
}

const ids = (related: ReadonlyArray<{ readonly id: string }>) => related.map(({ id }) => id).sort();

describe('include() over a list of ids that is null, missing or empty', () => {
  it(
    'loads nothing for such a list, and keeps its document on the page',
    () =>
      withMongoPort<Contract>({ contractJson }, async ({ db, mongoDb }) => {
        await insertDocuments(mongoDb);
        const articles = db.articles
          .select('id')
          .orderBy({ id: 1 })
          .include('topicsById')
          .include('topicsByCode')
          .include('topicsByNumber');
        const read = async (query: typeof articles) =>
          (await query.all().toArray()).map((article) => [
            article.id,
            ids(article.topicsById),
            ids(article.topicsByCode),
            ids(article.topicsByNumber),
          ]);

        const rows = [
          ['a-missing', [], [], []],
          ['b-null', [], [], []],
          ['c-empty', [], [], []],
          ['d-keys', ['z-key'], ['z-key'], ['z-key']],
        ];
        expect({
          all: await read(articles),
          limit: await read(articles.limit(2)),
          offset: await read(articles.offset(2).limit(2)),
        }).toEqual({ all: rows, limit: rows.slice(0, 2), offset: rows.slice(2) });
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'does not load the documents with such a list from the other side',
    () =>
      withMongoPort<Contract>({ contractJson }, async ({ db, mongoDb }) => {
        await insertDocuments(mongoDb);
        const topics = db.topics
          .select('id')
          .orderBy({ id: 1 })
          .include('articlesById')
          .include('articlesByCode')
          .include('articlesByNumber');
        const read = async (query: typeof topics) =>
          (await query.all().toArray()).map((topic) => [
            topic.id,
            ids(topic.articlesById),
            ids(topic.articlesByCode),
            ids(topic.articlesByNumber),
          ]);

        const rows = [
          ['m-missing', [], [], []],
          ['n-null', [], [], []],
          ['z-key', ['d-keys'], ['d-keys'], ['d-keys']],
        ];
        expect({ all: await read(topics), limit: await read(topics.limit(2)) }).toEqual({
          all: rows,
          limit: rows.slice(0, 2),
        });
      }),
    timeouts.spinUpMongoMemoryServer,
  );
});

describe('include() over a single optional key to an optional field', () => {
  it(
    'loads null for a document without the key, once, and limit counts it once',
    () =>
      withMongoPort<Contract>({ contractJson }, async ({ db, mongoDb }) => {
        await insertDocuments(mongoDb);
        const articles = db.articles.select('id').orderBy({ id: 1 }).include('lead');
        const read = async (query: typeof articles) =>
          (await query.all().toArray()).map(({ id, lead }) => [id, lead?.id ?? null]);

        const rows = [
          ['a-missing', null],
          ['b-null', null],
          ['c-empty', null],
          ['d-keys', 'z-key'],
        ];
        expect({ all: await read(articles), limit: await read(articles.limit(2)) }).toEqual({
          all: rows,
          limit: rows.slice(0, 2),
        });
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'loads nothing from the other side for a document without the field, and limit counts it once',
    () =>
      withMongoPort<Contract>({ contractJson }, async ({ db, mongoDb }) => {
        await insertDocuments(mongoDb);
        const topics = db.topics
          .select('id')
          .orderBy({ id: 1 })
          .include('leads')
          .include('oneLead');
        const read = async (query: typeof topics) =>
          (await query.all().toArray()).map(({ id, leads, oneLead }) => [
            id,
            ids(leads),
            oneLead?.id ?? null,
          ]);

        const rows = [
          ['m-missing', [], null],
          ['n-null', [], null],
          ['z-key', ['d-keys'], 'd-keys'],
        ];
        expect({ all: await read(topics), limit: await read(topics.limit(2)) }).toEqual({
          all: rows,
          limit: rows.slice(0, 2),
        });
      }),
    timeouts.spinUpMongoMemoryServer,
  );
});
