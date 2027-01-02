import type { MongoMiddleware, MongoRuntimeTransactionContext } from '@internal/mongo-runtime';
import { timeouts } from '@repo/test-utils';
import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectObserved, dbName, type Observed, startReplicaSet } from './transaction-fixtures';

type Tx = MongoRuntimeTransactionContext;

let replSet: MongoMemoryReplSet;
let observed: Observed;
let events: string[];

const recorder: MongoMiddleware = {
  name: 'recorder',
  async activityStarted({ kind }, ctx) {
    events.push(`${kind} started, inside=${ctx.inTransaction()}`);
  },
  async activityEnded({ kind }, { outcome }) {
    events.push(`${kind} ${outcome}`);
  },
  async activityFinalized({ kind }, { outcome }) {
    events.push(`${kind} finalized ${outcome}`);
  },
};
const finalized = () => events.filter((event) => event.includes('finalized'));

const movements = () =>
  observed.mongoClient.db(dbName).collection<{ _id: number; sku: number }>('movements');
const stored = async () =>
  (await movements().find().sort({ _id: 1 }).toArray()).map(({ _id }) => _id);
const insert = (_id: number) =>
  observed.db.raw.collection('movements').insertOne({ _id, sku: 1 }).build();
const write = (tx: Tx, _id: number) => tx.query(insert(_id)).toArray();
const update = (tx: Tx) =>
  tx.execute(
    observed.db.raw
      .collection('movements')
      .updateOne({ _id: 1 }, { $set: { sku: 2 } })
      .build(),
  );
const caught = (work: PromiseLike<unknown>) =>
  Promise.resolve(work).then(
    () => undefined,
    (error: unknown) => error,
  );
const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 20));

const commitFailed = { code: 'RUNTIME.TRANSACTION_COMMIT_FAILED' };
const rolledBack = { code: 'DRIVER.TRANSACTION_ROLLED_BACK' };
const suspended = { code: 'RUNTIME.TRANSACTION_SUSPENDED' };
const closed = { code: 'RUNTIME.TRANSACTION_CLOSED' };
const leftOpen = { ...commitFailed, cause: { ...rolledBack, cause: suspended } };

beforeAll(async () => {
  replSet = await startReplicaSet();
}, timeouts.spinUpMongoMemoryServer);

afterAll(async () => {
  await replSet?.stop();
}, timeouts.spinUpMongoMemoryServer);

beforeEach(async () => {
  events = [];
  observed = await connectObserved(replSet.getUri(), [recorder]);
  await movements().deleteMany({});
  observed.sent.length = 0;
});

afterEach(async () => {
  try {
    expect(observed.unendedSessions()).toEqual([]);
  } finally {
    await observed.close();
  }
});

describe('an inner transaction that succeeds', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  it('is stored with the outer one, at any depth, and sends no command of its own', async () => {
    const result = await observed.runtime.transaction(async (tx) => {
      await write(tx, 1);
      const inner = await tx.transaction(async (second) => {
        await write(second, 2);
        return second.transaction(async (third) => {
          await write(third, 3);
          expect(await write(third, 4)).toHaveLength(1);
          return 'deepest';
        });
      });
      await write(tx, 5);
      expect(observed.sent).toEqual(Array(5).fill('insert'));
      return inner;
    });

    expect(result).toBe('deepest');
    expect(observed.sent).toEqual([...Array(5).fill('insert'), 'commitTransaction']);
    expect(await stored()).toEqual([1, 2, 3, 4, 5]);
  });

  it('is not stored when the outer one fails afterwards', async () => {
    const reason = new Error('outer');
    const outcome = observed.runtime.transaction(async (tx) => {
      await tx.transaction((inner) => write(inner, 1));
      throw reason;
    });
    await expect(outcome).rejects.toBe(reason);
    expect(await stored()).toEqual([]);
    expect(finalized()).toEqual([
      'statement finalized rolled-back',
      'transaction finalized rolled-back',
      'transaction finalized rolled-back',
    ]);
  });

  it('is an activity inside the outer one, finalized with the outermost', async () => {
    await observed.runtime.transaction((tx) => tx.transaction((inner) => write(inner, 1)));
    expect(events).toEqual([
      'transaction started, inside=false',
      'transaction started, inside=true',
      'statement started, inside=true',
      'statement succeeded',
      'transaction succeeded',
      'transaction succeeded',
      'statement finalized committed',
      'transaction finalized committed',
      'transaction finalized committed',
    ]);
  });
});

describe('an inner callback that throws', { timeout: timeouts.spinUpMongoMemoryServer }, () => {
  it.each([
    ['after a write', true],
    ['before it has sent anything', false],
  ])('rolls back everything at once: %s', async (_name, writes) => {
    const reason = new Error('inner');
    const outcome = await caught(
      observed.runtime.transaction(async (tx) => {
        await write(tx, 1);
        const failure = await caught(
          tx.transaction(async (inner) => {
            if (writes) await write(inner, 2);
            throw reason;
          }),
        );
        expect(failure).toBe(reason);
        expect(observed.sent.at(-1)).toBe('abortTransaction');
        observed.sent.length = 0;

        const refused = { ...rolledBack, cause: reason };
        await expect(write(tx, 3)).rejects.toMatchObject(refused);
        await expect(update(tx)).rejects.toMatchObject(refused);
        let called = false;
        const second = tx.transaction(async () => {
          called = true;
        });
        await expect(second).rejects.toMatchObject(refused);
        expect(called).toBe(false);
      }),
    );

    expect(outcome).toMatchObject({
      ...commitFailed,
      message: expect.stringMatching(
        /callback of a transaction\(\) call failed: inner\. .*nothing it wrote was stored/,
      ),
      cause: { ...rolledBack, cause: reason },
    });
    expect(observed.sent).toEqual([]);
    expect(await stored()).toEqual([]);
    expect(new Set(finalized())).toEqual(
      new Set(['statement finalized rolled-back', 'transaction finalized rolled-back']),
    );
  });

  it('rejects every level with its error when nobody catches it', async () => {
    const reason = new Error('deepest');
    const outcome = observed.runtime.transaction(async (tx) => {
      await write(tx, 1);
      await tx.transaction((second) => second.transaction(() => Promise.reject(reason)));
    });
    await expect(outcome).rejects.toBe(reason);
    expect(await stored()).toEqual([]);
  });

  it('gives the caller the thrown value also when it has no text', async () => {
    const thrown = Object.create(null);
    const outcome = observed.runtime.transaction(async (tx) => {
      await write(tx, 1);
      await tx.transaction(() => Promise.reject(thrown));
    });
    expect(await caught(outcome)).toBe(thrown);
    expect(observed.unendedSessions()).toEqual([]);
    expect(await stored()).toEqual([]);
  });

  it('rolls back everything when the level between catches it', async () => {
    const reason = new Error('deepest');
    const outcome = await caught(
      observed.runtime.transaction(async (tx) => {
        await write(tx, 1);
        const middle = await caught(
          tx.transaction(async (second) => {
            await caught(second.transaction(() => Promise.reject(reason)));
          }),
        );
        expect(middle).toMatchObject({ ...commitFailed, cause: { ...rolledBack, cause: reason } });
      }),
    );
    expect(outcome).toMatchObject({ ...commitFailed, cause: { cause: reason } });
    expect(await stored()).toEqual([]);
  });
});

describe('a failed statement inside', { timeout: timeouts.spinUpMongoMemoryServer }, () => {
  it('rejects the inner call and the outer one when the inner callback catches it', async () => {
    const duplicate = { ...rolledBack, cause: { code: 11000 } };
    const outcome = await caught(
      observed.runtime.transaction(async (tx) => {
        await write(tx, 1);
        const failure = await caught(
          tx.transaction(async (inner) => {
            await caught(write(inner, 1));
          }),
        );
        expect(failure).toMatchObject({ ...commitFailed, cause: duplicate });
        await expect(write(tx, 2)).rejects.toMatchObject(duplicate);
      }),
    );
    expect(outcome).toMatchObject({ ...commitFailed, cause: duplicate });
    expect(await stored()).toEqual([]);
  });

  it('says that an inner transaction does not save the rest when the outer callback catches it', async () => {
    const outcome = await caught(
      observed.runtime.transaction(async (tx) => {
        await write(tx, 1);
        await caught(tx.transaction((inner) => write(inner, 1)));
      }),
    );
    expect(outcome).toMatchObject({
      ...commitFailed,
      message: expect.stringMatching(
        /E11000.*neither does an inner transaction.*after the outermost/,
      ),
      cause: { ...rolledBack, cause: { code: 11000 } },
    });
    expect(await stored()).toEqual([]);
  });

  it('stays the cause when the inner callback then throws another error', async () => {
    const later = new Error('later');
    const outcome = await caught(
      observed.runtime.transaction(async (tx) => {
        await write(tx, 1);
        const failure = await caught(
          tx.transaction(async (inner) => {
            await caught(write(inner, 1));
            throw later;
          }),
        );
        expect(failure).toBe(later);
      }),
    );
    expect(outcome).toMatchObject({
      ...commitFailed,
      cause: { ...rolledBack, cause: { code: 11000 } },
    });
  });

  it('calls no further inner callback when the outer callback caught it', async () => {
    let called = false;
    const outcome = observed.runtime.transaction(async (tx) => {
      await write(tx, 1);
      await caught(write(tx, 1));
      await tx.transaction(async () => {
        called = true;
      });
    });
    await expect(outcome).rejects.toMatchObject({ ...rolledBack, cause: { code: 11000 } });
    expect(called).toBe(false);
  });
});

describe('work on the outer context', { timeout: timeouts.spinUpMongoMemoryServer }, () => {
  it('is refused while the inner transaction is open, and harms nothing', async () => {
    await observed.runtime.transaction(async (tx) => {
      await tx.transaction(async (inner) => {
        await write(inner, 1);
        await expect(write(tx, 2)).rejects.toMatchObject(suspended);
        await expect(update(tx)).rejects.toMatchObject(suspended);
        await expect(tx.transaction(async () => 1)).rejects.toMatchObject(suspended);
      });
      await write(tx, 3);
    });
    expect(await stored()).toEqual([1, 3]);
  });

  it('rolls back everything when the inner callback sends it and lets the refusal through', async () => {
    const outcome = await caught(
      observed.runtime.transaction(async (tx) => {
        await write(tx, 1);
        await expect(tx.transaction(() => write(tx, 2))).rejects.toMatchObject(suspended);
        await expect(write(tx, 3)).rejects.toMatchObject({
          ...rolledBack,
          message: expect.stringMatching(
            /a call on the transaction around it was not sent.*nothing it wrote was stored/,
          ),
          cause: suspended,
        });
      }),
    );
    expect(outcome).toMatchObject(leftOpen);
    expect(await stored()).toEqual([]);
  });

  it('is refused to the second of two inner transactions started at once', async () => {
    const results = await observed.runtime.transaction((tx) =>
      Promise.allSettled([
        tx.transaction((inner) => write(inner, 1)),
        tx.transaction((inner) => write(inner, 2)),
      ]),
    );
    expect(results).toMatchObject([
      { status: 'fulfilled' },
      { status: 'rejected', reason: suspended },
    ]);
    expect(await stored()).toEqual([1]);
  });

  it('rolls back everything when Promise.all rejects with that refusal', async () => {
    const outcome = observed.runtime.transaction((tx) =>
      Promise.all([
        tx.transaction((inner) => write(inner, 1)),
        tx.transaction((inner) => write(inner, 2)),
      ]),
    );
    await expect(outcome).rejects.toMatchObject(suspended);
    expect(await stored()).toEqual([]);
  });

  it('is refused on an inner context after the end', async () => {
    const { ended, inner } = await observed.runtime.transaction(async (tx) => {
      const inner = await tx.transaction(async (inner) => ({ inner }));
      await expect(write(inner.inner, 1)).rejects.toMatchObject(closed);
      expect([tx.invalidated, inner.inner.invalidated]).toEqual([false, true]);
      return { ended: tx, ...inner };
    });
    await expect(write(inner, 1)).rejects.toMatchObject(closed);
    await expect(ended.transaction(async () => 1)).rejects.toMatchObject(closed);
    expect(await stored()).toEqual([]);
  });
});

describe('an inner call that was not awaited', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  /** Leaves a transaction open inside `tx`, which goes on writing after `tx` has ended. */
  function leaveOpen(tx: Tx) {
    const lateWrites: unknown[] = [];
    let reportWritten = () => {};
    const written = new Promise<void>((resolve) => {
      reportWritten = resolve;
    });
    const call = caught(
      tx.transaction(async (inner) => {
        await write(inner, 2);
        reportWritten();
        await pause();
        lateWrites.push(await caught(write(inner, 3)));
        expect(inner.invalidated).toBe(true);
      }),
    );
    return { written, call, lateWrites };
  }

  it('stores nothing when the outer callback returns', async () => {
    let open: ReturnType<typeof leaveOpen> | undefined;
    const outcome = await caught(
      observed.runtime.transaction(async (tx) => {
        await write(tx, 1);
        open = leaveOpen(tx);
        await open.written;
      }),
    );

    expect(outcome).toMatchObject(leftOpen);
    expect(await open?.call).toMatchObject({ ...commitFailed, cause: rolledBack });
    expect(open?.lateWrites).toMatchObject([closed]);
    expect(await stored()).toEqual([]);
    expect(new Set(finalized())).toEqual(
      new Set(['statement finalized rolled-back', 'transaction finalized rolled-back']),
    );
  });

  it('stores nothing when it was started in the last step', async () => {
    let call: Promise<unknown> | undefined;
    let called = false;
    const outcome = observed.runtime.transaction(async (tx) => {
      await write(tx, 1);
      call = caught(
        tx.transaction(async () => {
          called = true;
        }),
      );
    });
    await expect(outcome).rejects.toMatchObject(leftOpen);
    expect(await call).toMatchObject({ ...rolledBack, cause: suspended });
    expect(called).toBe(false);
    expect(await stored()).toEqual([]);
  });

  it('stores nothing when it was left open two levels down', async () => {
    let open: ReturnType<typeof leaveOpen> | undefined;
    const outcome = await caught(
      observed.runtime.transaction(async (tx) => {
        await write(tx, 1);
        const middle = await caught(
          tx.transaction(async (second) => {
            open = leaveOpen(second);
            await open.written;
          }),
        );
        expect(middle).toMatchObject(leftOpen);
        await expect(write(tx, 4)).rejects.toMatchObject({ ...rolledBack, cause: suspended });
      }),
    );
    expect(outcome).toMatchObject(leftOpen);
    await open?.call;
    expect(open?.lateWrites).toMatchObject([closed]);
    expect(await stored()).toEqual([]);
  });

  it('rejects with the outer callback`s error when that throws', async () => {
    const reason = new Error('outer');
    let open: ReturnType<typeof leaveOpen> | undefined;
    const outcome = await caught(
      observed.runtime.transaction(async (tx) => {
        open = leaveOpen(tx);
        await open.written;
        throw reason;
      }),
    );
    expect(outcome).toBe(reason);
    expect(await open?.call).toMatchObject({ ...commitFailed, cause: { cause: reason } });
    expect(await stored()).toEqual([]);
  });
});

it('leaves the outer transaction usable when a middleware refuses the inner one', async () => {
  const refusal = new Error('refused');
  const other = await connectObserved(replSet.getUri(), [
    {
      name: 'refuser',
      activityStarted: async ({ kind }, ctx) => {
        if (kind === 'transaction' && ctx.inTransaction()) throw refusal;
      },
    },
  ]);
  try {
    await other.runtime.transaction(async (tx) => {
      await expect(tx.transaction(async () => 1)).rejects.toBe(refusal);
      await write(tx, 1);
    });
    expect(await stored()).toEqual([1]);
    expect(other.unendedSessions()).toEqual([]);
  } finally {
    await other.close();
  }
});
