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
import { describe, expect, it } from 'vitest';
import prisma6ContractJson from '../../mongo/document-reads/_fixture/generated/contract.json' with {
  type: 'json',
};

const SCRIPT = 'skills/prisma-8/references/scripts/find-unreadable-documents.ts';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../../../../..');
const { findUnreadableDocuments, report } = await import(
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
const contractJson: unknown = JSON.parse(
  JSON.stringify(mongoTargetDescriptor.contractSerializer.serializeContract(contract as never)),
);

const oid = (n: number) => new ObjectId(n.toString(16).padStart(24, '0'));
const hex = (n: number) => oid(n).toHexString();

function find(
  stored: Readonly<Record<string, readonly unknown[]>>,
  idCount?: number,
  json: unknown = contractJson,
) {
  return findUnreadableDocuments(
    json,
    {
      mongo,
      contractFromJson,
      documentsOf: async function* (collection: string) {
        yield* stored[collection] ?? [];
      },
    },
    idCount,
  );
}

const user = (n: number, change: Readonly<Record<string, unknown>> = {}) => ({
  _id: oid(n),
  full_name: 'Ada',
  homes: [],
  ...change,
});

describe('find-unreadable-documents', () => {
  it('finds nothing when every document fits', async () => {
    const found = await find({
      users: [user(1), user(2, { homes: [{ city: 'Paris' }] })],
      tasks: [{ _id: oid(3), type: 'bug', title: 'a', severity: 'high' }],
    });
    expect(found).toEqual([]);
    expect(report(found)).toBe('Every document can be read with this contract.');
  });

  it('counts the documents each field is refused in, by the reason the client gives', async () => {
    const found = await find(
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
      2,
    );
    expect(found.map(({ message: _message, ...rest }: { message: string }) => rest)).toEqual([
      {
        kind: 'refused',
        root: 'users',
        collection: 'users',
        field: 'full_name',
        problem: 'missing-value',
        documents: 1,
        ids: [hex(1)],
      },
      {
        kind: 'refused',
        root: 'users',
        collection: 'users',
        field: 'hits',
        problem: 'value-refused',
        documents: 1,
        ids: [hex(1)],
      },
      {
        kind: 'refused',
        root: 'users',
        collection: 'users',
        field: 'homes[].city',
        problem: 'value-refused',
        documents: 3,
        ids: [hex(3), hex(4)],
      },
      {
        kind: 'refused',
        root: 'users',
        collection: 'users',
        field: 'full_name',
        problem: 'null-value',
        documents: 1,
        ids: [hex(6)],
      },
      {
        kind: 'refused',
        root: 'tasks',
        collection: 'tasks',
        field: 'severity',
        problem: 'missing-value',
        documents: 1,
        ids: [hex(7)],
      },
    ]);
    expect(report(found)).toContain(
      `users: homes[].city (collection users): value-refused in 3 documents\n  _id: ${hex(3)}, ${hex(4)}, …\n  first: Failed to decode field homes.1.city of the document with _id ${hex(3)} in collection 'users'`,
    );
  });

  it('reports a relation key stored in another type, whose include would find nothing', async () => {
    const found = await find({ posts: [{ _id: oid(1), authorId: hex(2) }] });
    expect(found).toMatchObject([
      { kind: 'refused', root: 'posts', field: 'authorId', problem: 'value-refused' },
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
    const found = await find(
      {
        T: [
          { _id: oid(1), ...complete, point: { x: 1 }, points: [{ x: 1 }, { x: 2 }] },
          { _id: oid(2), ...complete, point: { x: 1, s: [] }, tags: null, points: [] },
        ],
      },
      5,
      prisma6ContractJson,
    );
    const list = { kind: 'missing-list', root: 'T', collection: 'T' };
    expect(found).toEqual([
      { ...list, field: 'tags', documents: 2, ids: [hex(1), hex(2)] },
      { ...list, field: 'point.s', documents: 1, ids: [hex(1)] },
      { ...list, field: 'points[].s', documents: 1, ids: [hex(1)] },
    ]);
    expect(report(found)).toBe(
      `Every document can be read with this contract.

These lists are not stored. They read as [], and a filter such as where({ tags: [] }) does not find them:

T: tags (collection T): missing-list in 2 documents
  _id: ${hex(1)}, ${hex(2)}

T: point.s (collection T): missing-list in 1 document
  _id: ${hex(1)}

T: points[].s (collection T): missing-list in 1 document
  _id: ${hex(1)}`,
    );
  });
});
