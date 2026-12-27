import { blindCast } from '@internal/utils/casts';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  type ActivityHandle,
  type ActivitySource,
  activitySource,
  delegatingActivitySource,
  findActivitySource,
  startActivityOn,
  startOwnCall,
} from '../src/activity-handle';
import type { SqlMiddleware } from '../src/middleware/sql-middleware';
import { runPreparedExecute } from '../src/prepared/prepared-execute';
import { runPreparedQuery } from '../src/prepared/prepared-query';
import { SqlRuntimeBase, withTransaction } from '../src/sql-runtime';
import { UnobservedCall } from '../src/unobserved-call';
import { testCall } from './client-activity-kinds';
import { affectedCountPlan } from './closed-runtime-stub';
import { loop, type QueryRowsOptions, queryRowsSetup } from './query-rows-fixtures';

type Handle = ActivityHandle<'test-call'>;

const replaceableMethods = blindCast<
  Record<'ea_startActivityOnRoute' | 'ea_queryAgainstQueryable', (...args: never[]) => unknown>,
  'the methods are protected, and a tracing tool replaces them all the same'
>(SqlRuntimeBase.prototype);

class ClientRuntime extends SqlRuntimeBase {}

function setup(options: QueryRowsOptions = {}, middleware: readonly SqlMiddleware[] = []) {
  const { runtimeOptions, plan, trace } = queryRowsSetup(options);
  const runtime = new ClientRuntime({ ...runtimeOptions, middleware, closeRefusal: 'at-once' });
  const acquireConnection = vi.mocked(runtimeOptions.driver.acquireConnection);
  return { runtime, plan, trace, acquireConnection };
}

function sourceOf(target: Parameters<typeof findActivitySource>[0]): ActivitySource {
  const source = findActivitySource(target);
  if (source === undefined) throw new Error('it has no activity source');
  return source;
}

const forms: Record<string, (runtime: ClientRuntime) => Promise<Handle>> = {
  'the handle that any client gets': (runtime) => startActivityOn(runtime, testCall),
  'the call of the ORM that nothing can see': (runtime) =>
    startOwnCall(sourceOf(runtime), testCall),
};

/** Whether `promise` settles within a few turns of the event loop. */
async function settles(promise: Promise<unknown>): Promise<boolean> {
  let settled = false;
  promise.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    },
  );
  for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setImmediate(resolve));
  return settled;
}

const errorOf = (work: PromiseLike<unknown>) =>
  work.then(
    () => undefined,
    (error: Error & { code: string; details: Record<string, unknown> }) => ({
      code: error.code,
      message: error.message,
      details: error.details,
    }),
  );

describe.each(Object.entries(forms))('%s', (_form, start) => {
  let context: ReturnType<typeof setup>;
  beforeEach(() => {
    context = setup({ ids: [1, 2] });
  });

  it('is made in the turn it is asked for, so a runtime closed right after waits for it', async () => {
    const { runtime, plan, trace } = context;
    const starting = start(runtime);
    const closing = runtime.close();
    const handle = await starting;

    expect(await handle.query(plan)).toEqual([{ id: 1 }, { id: 2 }]);
    expect(await settles(closing)).toBe(false);
    await handle.end({ outcome: 'succeeded' });
    await closing;
    expect(trace.at(-1)).toBe('driver closed');
  });

  it('is refused once the runtime is closed, and does not keep it open', async () => {
    const { runtime, trace } = context;
    const closing = runtime.close();

    await expect(start(runtime)).rejects.toMatchObject({ code: 'DRIVER.NOT_CONNECTED' });
    await closing;
    expect(trace).toEqual(['driver closed']);
  });

  it('may send several statements, open a transaction and start an activity while the runtime closes', async () => {
    const { runtime, plan, trace } = context;
    const handle = await start(runtime);
    const closing = runtime.close();

    await handle.query(plan);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(await loop(handle.query(plan))).toHaveLength(2);
    expect(await handle.execute(plan)).toEqual({ affectedRows: 0 });
    const inTransaction = await handle.transaction(async (tx) => [
      await tx.query(plan),
      await tx.query(plan),
    ]);
    expect(inTransaction).toHaveLength(2);
    const nested = await handle.startActivity(testCall);
    expect(await nested.query(plan)).toHaveLength(2);
    await nested.end({ outcome: 'succeeded' });
    expect(await settles(closing)).toBe(false);
    expect(trace).not.toContain('driver closed');

    await handle.end({ outcome: 'succeeded' });
    await closing;
    expect(trace.at(-1)).toBe('driver closed');
  });

  it.each(['succeeded', 'failed', 'stopped'] as const)(
    'lets the runtime close when it has ended %s',
    async (outcome) => {
      const { runtime } = context;
      const handle = await start(runtime);
      const closing = runtime.close();
      expect(await settles(closing)).toBe(false);

      await handle.end({ outcome });

      expect(await settles(closing)).toBe(true);
    },
  );

  it.each([
    ['open', false],
    ['closing', true],
  ])(
    'refuses everything beneath it once it has ended, before it takes a connection, on a runtime that is %s',
    async (_state, closes) => {
      const { runtime, plan, trace, acquireConnection } = context;
      const statement = await runtime.prepare({}, () => plan);
      const execution = await runtime.prepare({}, () => affectedCountPlan());
      const handle = await start(runtime);
      const unread = handle.query(plan);
      await handle.end({ outcome: 'succeeded' });
      const other = await start(runtime);
      const closing = closes ? runtime.close() : undefined;
      trace.length = 0;
      acquireConnection.mockClear();

      const refused = [
        unread.toArray(),
        handle.query(plan).toArray(),
        loop(handle.query(plan)),
        handle.execute(plan),
        runPreparedQuery(handle, statement, {}, undefined).toArray(),
        runPreparedExecute(handle, execution, {}),
        handle.transaction(async () => expect.fail('the transaction has begun')),
        handle.startActivity(testCall),
      ];

      for (const work of refused) {
        expect(await errorOf(work)).toEqual({
          code: 'RUNTIME.ACTIVITY_NOT_ACCEPTING_CHILDREN',
          message: "An activity was started beneath a 'test-call' activity that has ended",
          details: { parentKind: 'test-call', parentId: handle.activity.id },
        });
      }
      expect(trace).toEqual([]);
      expect(acquireConnection).not.toHaveBeenCalled();
      await other.end({ outcome: 'succeeded' });
      await closing;
    },
  );

  it('refuses to end twice', async () => {
    const { runtime } = context;
    const [handle, other] = [await start(runtime), await start(runtime)];
    await handle.end({ outcome: 'succeeded' });

    expect(await errorOf(handle.end({ outcome: 'succeeded' }))).toEqual({
      code: 'RUNTIME.ACTIVITY_ALREADY_ENDED',
      message: "The 'test-call' activity has already ended",
      details: { kind: 'test-call', id: handle.activity.id },
    });
    const closing = runtime.close();
    expect(await settles(closing)).toBe(false);
    await other.end({ outcome: 'succeeded' });
    await closing;
  });

  it('ends with an error while rows, a transaction or an activity beneath it are open', async () => {
    const { runtime, plan } = context;
    const handle = await start(runtime);
    const rows = handle.query(plan)[Symbol.asyncIterator]();
    await rows.next();
    const nested = await handle.startActivity(testCall);
    let finish = () => {};
    const transaction = handle.transaction(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    await new Promise((resolve) => setImmediate(resolve));

    expect(await errorOf(handle.end({ outcome: 'succeeded' }))).toEqual({
      code: 'RUNTIME.ACTIVITY_CHILDREN_OPEN',
      message: "The 'test-call' activity ended while 3 activities beneath it had not ended",
      details: { kind: 'test-call', id: handle.activity.id, openChildren: 3 },
    });
    finish();
    await transaction;
    await nested.end({ outcome: 'succeeded' });
    await rows.return?.();
    await runtime.close();
  });

  it('ends once a loop has stopped early and a statement has failed', async () => {
    const { runtime, plan } = setup({ ids: [1, 2], undecodable: 2 });
    const handle = await start(runtime);
    for await (const row of handle.query(plan)) {
      expect(row).toEqual({ id: 1 });
      break;
    }
    await expect(handle.query(plan).toArray()).rejects.toMatchObject({
      code: 'RUNTIME.DECODE_FAILED',
    });

    expect(await errorOf(handle.end({ outcome: 'failed' }))).toBeUndefined();
    await runtime.close();
  });

  it('has the members of an activity, and computes its hash once', async () => {
    const { runtime, plan } = context;
    const handle = await start(runtime);
    const { activity } = handle;

    expect(activity).toMatchObject({ kind: 'test-call', annotations: new Map() });
    expect(activity.id).toMatch(/^[\da-f-]{36}$/);
    expect(activity.id).toBe(handle.activity.id);
    expect(await activity.contentHash()).toBe('call-hash');
    expect(handle.intercepted).toBeUndefined();
    expect(handle.inTransaction()).toBe(false);
    expect(await handle.planContentHash(plan)).toBe(await sourceOf(runtime).planContentHash(plan));
    await handle.end({ outcome: 'succeeded' });
  });
});

describe('startOwnCall()', () => {
  const isUnobserved = async (source: ActivitySource) => {
    const handle = await startOwnCall(source, testCall);
    await handle.end({ outcome: 'succeeded' });
    return handle instanceof UnobservedCall;
  };

  it('gives the light form on a runtime without middleware, also through a source that looks it up', async () => {
    const { runtime } = setup();

    expect(await isUnobserved(sourceOf(runtime))).toBe(true);
    expect(await isUnobserved(delegatingActivitySource(() => runtime))).toBe(true);
  });

  it('gives the full form when a middleware is there, even one without hooks for activities', async () => {
    const { runtime } = setup({}, [{ name: 'idle', familyId: 'sql' }]);

    expect(await isUnobserved(sourceOf(runtime))).toBe(false);
  });

  it('leaves the full form to startActivityOn(), whose handle a client may spread', async () => {
    const { runtime, plan } = setup({ ids: [1] });
    const handle = await startActivityOn(runtime, testCall);
    const copy = { ...handle };

    expect(handle).not.toBeInstanceOf(UnobservedCall);
    expect(await copy.query(plan)).toEqual([{ id: 1 }]);
    await copy.end({ outcome: 'succeeded' });
  });

  it('gives the full form on a connection and in a transaction', async () => {
    const { runtime } = setup();
    const connection = await runtime.connection();

    expect(await isUnobserved(sourceOf(connection))).toBe(false);
    await connection.release();
    expect(await withTransaction(runtime, (tx) => isUnobserved(sourceOf(tx)))).toBe(false);
    expect(
      await withTransaction(runtime, (tx) => isUnobserved(delegatingActivitySource(() => tx))),
    ).toBe(false);
  });

  it('starts the call through the replacement when something wraps the source', async () => {
    const { runtime } = setup();
    const source = sourceOf(runtime);
    const startActivity = vi.fn<ActivitySource['startActivity']>((activity) =>
      source.startActivity(activity),
    );
    const wrapped = [
      { ...source, startActivity },
      Object.assign(Object.create(source), { startActivity }),
      new Proxy(source, {
        get: (target, key, receiver) =>
          key === 'startActivity' ? startActivity : Reflect.get(target, key, receiver),
      }),
    ];

    for (const wrapper of wrapped) expect(await isUnobserved(wrapper)).toBe(false);
    expect(startActivity).toHaveBeenCalledTimes(3);
  });

  it('starts the call through a subclass that overrides how activities start', async () => {
    const started = vi.fn();
    class Overriding extends SqlRuntimeBase {
      protected override ea_startActivityOnRoute: SqlRuntimeBase['ea_startActivityOnRoute'] = (
        ...args
      ) => {
        started();
        return super.ea_startActivityOnRoute(...args);
      };
    }
    const runtime = new Overriding({ ...queryRowsSetup().runtimeOptions, middleware: [] });

    expect(await isUnobserved(runtime[activitySource])).toBe(false);
    expect(started).toHaveBeenCalledOnce();
  });

  it.each(['ea_startActivityOnRoute', 'ea_queryAgainstQueryable'] as const)(
    'gives the full handle once a tool has replaced %s on the class',
    async (method) => {
      const { runtime } = setup();
      expect(await isUnobserved(sourceOf(runtime))).toBe(true);
      const spy = vi.spyOn(replaceableMethods, method);
      onTestFinished(() => spy.mockRestore());

      expect(await isUnobserved(sourceOf(runtime))).toBe(false);
    },
  );
});
