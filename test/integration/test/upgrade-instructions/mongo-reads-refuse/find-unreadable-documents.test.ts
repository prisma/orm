import { fileURLToPath, pathToFileURL } from 'node:url';
import { defineContract, field, model, type, valueObject } from '@internal/mongo/contract-builder';
import mongo from '@internal/mongo/runtime';
import { contractFromJson } from '@internal/mongo/static';
import { mongoTargetDescriptor } from '@internal/target-mongo/control';
import { ObjectId } from 'mongodb';
import { dirname, join } from 'pathe';
import { describe, expect, it } from 'vitest';

const SCRIPT_PATHS = {
  app: 'upgrade-instructions/pending/mongo-reads-refuse/app/scripts/find-unreadable-documents/find-unreadable-documents.ts',
} as const;

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../../../../..');
const { findUnreadableDocuments, report } = await import(
  pathToFileURL(join(repoRoot, SCRIPT_PATHS.app)).href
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
const contract = defineContract({
  valueObjects: { Address },
  models: {
    User: model('User', {
      collection: 'users',
      fields: {
        id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
        name: field.scalar(type.String()).mongo({ field: 'full_name' }),
        homes: field.valueObject(Address).many(),
        hits: field.scalar(type.Int()).optional(),
      },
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

function find(stored: Readonly<Record<string, readonly unknown[]>>, idCount?: number) {
  return findUnreadableDocuments(
    contractJson,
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
      { root: 'users', collection: 'users', field: 'full_name', problem: 'missing-value', documents: 1, ids: [hex(1)] },
      { root: 'users', collection: 'users', field: 'hits', problem: 'value-refused', documents: 1, ids: [hex(1)] },
      { root: 'users', collection: 'users', field: 'homes[].city', problem: 'value-refused', documents: 3, ids: [hex(3), hex(4)] },
      { root: 'users', collection: 'users', field: 'full_name', problem: 'null-value', documents: 1, ids: [hex(6)] },
      { root: 'tasks', collection: 'tasks', field: 'severity', problem: 'missing-value', documents: 1, ids: [hex(7)] },
    ]);
    expect(report(found)).toContain(
      `users: homes[].city (collection users): value-refused in 3 documents\n  _id: ${hex(3)}, ${hex(4)}, …\n  first: Failed to decode field homes.1.city of the document with _id ${hex(3)} in collection 'users'`,
    );
  });
});
