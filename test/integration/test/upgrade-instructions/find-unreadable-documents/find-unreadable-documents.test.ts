import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  defineContract,
  field,
  model,
  rel,
  type,
  valueObject,
} from '@internal/mongo/contract-builder';
import mongo from '@internal/mongo/runtime';
import { contractFromJson } from '@internal/mongo/static';
import { mongoTargetDescriptor } from '@internal/target-mongo/control';
import { ObjectId } from 'mongodb';
import { dirname, join } from 'pathe';
import { afterEach, describe, expect, it, vi } from 'vitest';
import prisma6ContractJson from '../../mongo/document-reads/_fixture/generated/contract.json' with {
  type: 'json',
};

const SCRIPT = 'skills/prisma-8/references/scripts/find-unreadable-documents.ts';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../../../../..');
const { databaseOf, findUnreadableDocuments, provideTemporal, report } = await import(
  pathToFileURL(join(repoRoot, SCRIPT)).href
);

const Address = valueObject('Address', { fields: { city: field.scalar(type.String()) } });
const Task = model('Task', {
  collection: 'tasks',
  fields: {
    _id: field.scalar(type.ObjectId()),
    kind: field.scalar(type.String()).mongo({ field: 'type' }),
    title: field.scalar(type.String()),
  },
  discriminator: { field: 'kind', variants: { Bug: { value: 'bug' } } },
});
const User = model('User', {
  collection: 'users',
  fields: {
    id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
    name: field.scalar(type.String()).mongo({ field: 'full_name' }),
    homes: field.valueObject(Address).many(),
    hits: field.scalar(type.Int()).optional(),
  },
});
const contract = defineContract({
  valueObjects: { Address },
  models: {
    User,
    Post: model('Post', {
      collection: 'posts',
      fields: { _id: field.scalar(type.ObjectId()), authorId: field.scalar(type.ObjectId()) },
      relations: { author: rel.belongsTo(User, { from: 'authorId', to: User.ref('id') }) },
    }),
    Task,
    Bug: model('Bug', {
      collection: 'tasks',
      base: Task,
      fields: { severity: field.scalar(type.String()) },
    }),
  },
});
function jsonOf(built: unknown): unknown {
  return JSON.parse(
    JSON.stringify(mongoTargetDescriptor.contractSerializer.serializeContract(built as never)),
  );
}
const contractJson = jsonOf(contract);

const oid = (n: number) => new ObjectId(n.toString(16).padStart(24, '0'));
const hex = (n: number) => oid(n).toHexString();

async function resultOf(
  stored: Readonly<Record<string, readonly unknown[]>>,
  options: Readonly<Record<string, unknown>> = {},
  json: unknown = contractJson,
) {
  return findUnreadableDocuments(
    json,
    {
      mongo,
      contractFromJson,
      documentsOf: async function* (collection: string) {
        yield stored[collection] ?? [];
      },
    },
    options,
  );
}

async function find(...given: Parameters<typeof resultOf>) {
  return (await resultOf(...given)).findings;
}

const user = (n: number, change: Readonly<Record<string, unknown>> = {}) => ({
  _id: oid(n),
  full_name: 'Ada',
  homes: [],
  ...change,
});

describe('find-unreadable-documents', () => {
  it('says how many documents it read, and what it does not check, when every document fits', async () => {
    const result = await resultOf({
      users: [user(1), user(2, { homes: [{ city: 'Paris' }] })],
      tasks: [{ _id: oid(3), type: 'bug', title: 'a', severity: 'high' }],
    });
    expect(result.findings).toEqual([]);
    expect(report(result)).toBe(`Documents read:
  users (collection users): 2
  posts (collection posts): none. Is the collection empty or misspelt?
  tasks (collection tasks): 1

A read with this contract refuses none of these documents.

Not checked: embedded models, the length of a vector, and relations whose document is gone.`);
  });

  it('counts the documents each field is refused in, by the reason the client gives', async () => {
    const result = await resultOf(
      {
        users: [
          user(1, { full_name: undefined, hits: 'x' }),
          user(2),
          user(3, { homes: [{ city: 'Rome' }, { city: 5 }] }),
          user(4, { homes: [{ city: 5 }] }),
          user(5, { homes: [{ city: 5 }] }),
          user(6, { full_name: null }),
        ],
        tasks: [
          { _id: oid(7), type: 'bug', title: 'a' },
          { _id: oid(8), type: 'bug', title: 'a', severity: 'high' },
        ],
      },
      { ids: 2 },
    );
    expect(result.findings).toEqual([
      {
        kind: 'refused',
        root: 'users',
        collection: 'users',
        field: 'full_name',
        reason: 'missing-value',
        stored: 'missing',
        documents: 1,
        ids: [hex(1)],
      },
      {
        kind: 'refused',
        root: 'users',
        collection: 'users',
        field: 'full_name',
        reason: 'null-value',
        stored: 'null',
        documents: 1,
        ids: [hex(6)],
      },
      {
        kind: 'refused',
        root: 'users',
        collection: 'users',
        field: 'homes[].city',
        reason: 'value-refused',
        stored: 'number',
        documents: 3,
        ids: [hex(3), hex(4)],
      },
      {
        kind: 'refused',
        root: 'users',
        collection: 'users',
        field: 'hits',
        reason: 'value-refused',
        stored: 'string',
        documents: 1,
        ids: [hex(1)],
      },
      {
        kind: 'refused',
        root: 'tasks',
        collection: 'tasks',
        field: 'severity',
        reason: 'missing-value',
        stored: 'missing',
        documents: 1,
        ids: [hex(7)],
      },
    ]);
    expect(report(result)).toContain(
      `users: homes[].city (collection users): value-refused in 3 documents\n  _id: ${hex(3)}, ${hex(4)}, …\n  stored: number\n\n`,
    );
  });

  it('counts each stored type of a field apart', async () => {
    const hits = (n: number, value: unknown) => user(n, { hits: value });
    expect(await find({ users: [hits(1, 'x'), hits(2, { a: 1 }), hits(3, 'y')] })).toMatchObject([
      { field: 'hits', stored: 'string', documents: 2, ids: [hex(1), hex(3)] },
      { field: 'hits', stored: 'object', documents: 1, ids: [hex(2)] },
    ]);
  });

  it('prints an id that is an object or text as JSON', async () => {
    const id = { shop: 'a', number: 7 };
    const texts = { users: [user(1, { _id: id, hits: 'x' }), user(2, { _id: 'b-1', hits: 'x' })] };
    expect(await find(texts)).toContainEqual(
      expect.objectContaining({ field: 'hits', ids: ['{"shop":"a","number":7}', '"b-1"'] }),
    );
    const lists = { T: [{ _id: id }] };
    expect(await find(lists, {}, prisma6ContractJson)).toContainEqual(
      expect.objectContaining({ kind: 'missing-list', field: 'tags', ids: [JSON.stringify(id)] }),
    );
  });

  it('shows a stored value only when asked to', async () => {
    const stored = { users: [user(1, { hits: 'secret' })] };
    expect(report(await resultOf(stored))).not.toContain('secret');
    expect(report(await resultOf(stored, { values: true }))).toContain(
      `  first: Failed to decode field hits of the document with _id ${hex(1)} in collection 'users' with codec 'mongo/int32@1': mongo/int32@1 wire value must be a whole number from -2147483648 to 2147483647; received string "secret"`,
    );
  });

  it('finds each refused document in a batch, and none that fits', async () => {
    const users = Array.from({ length: 100 }, (_, n) =>
      user(n, n % 7 === 0 ? { full_name: n } : {}),
    );
    expect(await find({ users }, { ids: 100 })).toMatchObject([
      { field: 'full_name', documents: 15, ids: Array.from({ length: 15 }, (_, n) => hex(n * 7)) },
    ]);
  });

  it('reads only the collection it is given', async () => {
    const stored = { users: [user(1, { hits: 'x' })], posts: [{ _id: oid(1) }] };
    const { read, findings } = await resultOf(stored, { collection: 'posts' });
    expect(read).toEqual([{ root: 'posts', collection: 'posts', documents: 1 }]);
    expect(findings).toMatchObject([{ root: 'posts', field: 'authorId' }]);
  });

  it.each([
    ['mongodb://localhost/shop', 'shop'],
    ['mongodb+srv://u:p@host.example/my%20shop?retryWrites=true', 'my shop'],
    ['mongodb://a:1,b:2/shop?replicaSet=rs', 'shop'],
    ['mongodb://localhost', undefined],
    ['mongodb+srv://u:p@host.example/', undefined],
    ['mongodb+srv://u:p@host.example/?appName=x', undefined],
  ])('reads the database of %s as %s', (url, database) => {
    expect(databaseOf(url)).toBe(database);
  });

  it('reports a relation key stored in another type, whose include would find nothing', async () => {
    const found = await find({ posts: [{ _id: oid(1), authorId: hex(2) }] });
    expect(found).toMatchObject([
      { kind: 'refused', root: 'posts', field: 'authorId', reason: 'value-refused' },
    ]);
  });

  it('counts the lists Prisma 6 left out, which a read fills, apart from what it refuses', async () => {
    const complete = {
      s: 'a',
      i: 1,
      i32: 1,
      f: 1,
      b: true,
      big: 1,
      dt: new Date(0),
      oid: oid(1),
      bytes: Buffer.from('a'),
      role: 'USER',
      json: {},
    };
    const result = await resultOf(
      {
        T: [
          { _id: oid(1), ...complete, point: { x: 1 }, points: [{ x: 1 }, { x: 2 }] },
          { _id: oid(2), ...complete, point: { x: 1, s: [] }, tags: null, points: [] },
        ],
      },
      {},
      prisma6ContractJson,
    );
    const list = { kind: 'missing-list', root: 'T', collection: 'T' };
    expect(result.findings).toEqual([
      { ...list, field: 'point.s', documents: 1, ids: [hex(1)] },
      { ...list, field: 'points[].s', documents: 1, ids: [hex(1)] },
      { ...list, field: 'tags', documents: 2, ids: [hex(1), hex(2)] },
    ]);
    expect(report(result)).toContain(
      `A read with this contract refuses none of these documents.

These lists are not stored. They read as [], and a filter such as where({ tags: [] }) does not find them:

T: point.s (collection T): missing-list in 1 document
  _id: ${hex(1)}

T: points[].s (collection T): missing-list in 1 document
  _id: ${hex(1)}

T: tags (collection T): missing-list in 2 documents
  _id: ${hex(1)}, ${hex(2)}`,
    );
  });

  it('reports a relation whose fields the contract stores as different types, with no documents', async () => {
    const Author = model('Author', {
      collection: 'authors',
      fields: { _id: field.scalar(type.ObjectId()), number: field.scalar(type.Int()) },
    });
    const relations = defineContract({
      models: {
        Author,
        Book: model('Book', {
          collection: 'books',
          fields: {
            _id: field.scalar(type.ObjectId()),
            authorId: field.scalar(type.String()),
            authorNumber: field.scalar(type.BigInt()),
          },
          relations: {
            author: rel.belongsTo(Author, { from: 'authorId', to: Author.ref('_id') }),
            numbered: rel.belongsTo(Author, { from: 'authorNumber', to: Author.ref('number') }),
          },
        }),
      },
    });
    const result = await resultOf({}, {}, jsonOf(relations));
    const message =
      'Book.authorId is stored as string, and Author._id as objectId. Give both fields the same type.';
    expect(result.findings).toEqual([
      { kind: 'relation-types', model: 'Book', relation: 'author', message },
    ]);
    expect(report(result)).toContain(`Book: author\n  ${message}`);
  });

  describe('on a Node without Temporal', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('reads Temporal fields through the polyfill @prisma/orm-mongo requires', async () => {
      const polyfill = await import('temporal-polyfill');
      vi.stubGlobal('Temporal', undefined);
      const load = vi.fn(async () => polyfill);
      await provideTemporal(load);
      expect(load).toHaveBeenCalledWith('temporal-polyfill');

      const events = defineContract({
        models: {
          Event: model('Event', {
            collection: 'events',
            fields: { _id: field.scalar(type.ObjectId()), at: field.scalar(type.DateInstant()) },
          }),
        },
      });
      const found = await find(
        {
          events: [
            { _id: oid(1), at: new Date(0) },
            { _id: oid(2), at: 'x' },
          ],
        },
        {},
        jsonOf(events),
      );
      expect(found).toMatchObject([{ kind: 'refused', field: 'at', ids: [hex(2)] }]);
    });
  });
});
