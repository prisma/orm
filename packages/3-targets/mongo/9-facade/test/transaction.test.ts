import mongoRuntimeDriver from '@internal/driver-mongo/runtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineContract, field, model, type } from '../src/exports/contract-builder';
import mongo from '../src/runtime/mongo';

const Account = model('Account', {
  collection: 'accounts',
  fields: {
    _id: field.scalar(type.ObjectId()),
    email: field.scalar(type.String()),
  },
});

const contract = defineContract({ models: { Account } });
const url = 'mongodb://localhost:27017/app';

const connect = vi.fn(async () => undefined);
const commit = vi.fn(async () => undefined);
const rollback = vi.fn(async () => undefined);
const document = { email: 'a@example.com' };

async function* oneDocument<Row>(): AsyncGenerator<Row> {
  yield document as Row;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(mongoRuntimeDriver, 'create').mockImplementation(() => ({
    familyId: 'mongo',
    targetId: 'mongo',
    connect,
    execute: () => expect.unreachable('sent outside the transaction'),
    run: vi.fn(),
    beginTransaction: async () => ({ execute: oneDocument, commit, rollback }),
    close: async () => undefined,
  }));
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('db.transaction', () => {
  it('connects on the first use and resolves with the result of the callback', async () => {
    const db = mongo({ contract, url });
    expect(connect).not.toHaveBeenCalled();

    expect(await db.transaction(async () => 'done')).toBe('done');

    expect(connect).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenCalledTimes(1);
    await db.close();
  });

  it('sends what every member of tx runs on the transaction', async () => {
    const db = mongo({ contract, url });

    const results = await db.transaction(async (tx) => {
      const plan = tx.mql.from('accounts').project('email').build();
      const byEmail = await tx.prepare({ email: 'mongo/string@1' }, (p) =>
        tx.orm.Account.where({ email: p.email }).select('email').prepared.first(),
      );
      return [
        await tx.orm.Account.select('email').first(),
        (await tx.query(plan))[0],
        (await tx.query(tx.raw.collection('accounts').aggregate([]).build()))[0],
        await byEmail.query(tx, { email: 'a@example.com' }),
      ];
    });

    expect(results).toMatchObject([document, document, document, document]);
    await db.close();
  });

  it('gives a tx with the builders of the client, live state and no transaction of its own', async () => {
    const db = mongo({ contract, url });

    const { kept } = await db.transaction(async (tx) => {
      expect({ mql: tx.mql, raw: tx.raw, enums: tx.enums }).toEqual({
        mql: db.mql,
        raw: db.raw,
        enums: db.enums,
      });
      expect('transaction' in tx).toBe(false);
      expect(tx.invalidated).toBe(false);
      return { kept: tx };
    });

    expect(kept.invalidated).toBe(true);
    await db.close();
  });

  it('lets the callback prepare and run a statement after db.close() was called', async () => {
    const db = mongo({ contract, url });
    let closing: Promise<void> | undefined;

    const found = await db.transaction(async (tx) => {
      closing = db.close();
      const all = await tx.prepare({ email: 'mongo/string@1' }, (p) =>
        tx.orm.Account.where({ email: p.email }).select('email').prepared.first(),
      );
      return all.query(tx, { email: 'a@example.com' });
    });
    await closing;

    expect(found).toEqual(document);
    expect(commit).toHaveBeenCalledTimes(1);
  });
});
