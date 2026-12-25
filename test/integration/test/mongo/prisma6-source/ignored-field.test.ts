import { Long } from 'mongodb';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { timeouts, withMongoPort } from '../../_harness/mongo';
import type { Contract } from './_fixture/generated/contract';
import contractJson from './_fixture/generated/contract.json' with { type: 'json' };

describe('a field a Prisma 6 MongoDB schema marks @ignore', () => {
  it(
    'is not in what the ORM reads, and keeps its value when the ORM updates the document',
    () =>
      withMongoPort<Contract>({ contractJson }, async ({ db, mongoDb }) => {
        const memos = mongoDb.collection('Memo');
        const { insertedId } = await memos.insertOne({ title: 'Hello', views: Long.fromNumber(7) });

        const read = await db.Memo.where({ title: 'Hello' }).first();
        expect(read).toEqual({ id: insertedId.toHexString(), title: 'Hello' });
        expectTypeOf<Extract<keyof NonNullable<typeof read>, string>>().toEqualTypeOf<
          'id' | 'title'
        >();

        await db.Memo.where({ title: 'Hello' }).updateFirst({ title: 'Goodbye' });
        expect(await memos.findOne({ _id: insertedId })).toEqual({
          _id: insertedId,
          title: 'Goodbye',
          views: 7,
        });
      }),
    timeouts.spinUpMongoMemoryServer,
  );
});
