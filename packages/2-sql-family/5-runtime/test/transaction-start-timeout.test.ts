import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { withTransaction } from '../src/sql-runtime';
import { deferred } from './closed-runtime-stub';
import { createSetup, names } from './transaction-activity-fixtures';

beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it.each([0, -1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, 2147483648])(
  'refuses invalid startTimeout %s before acquisition',
  async (startTimeout) => {
    const { runtime, driver } = createSetup({ closeRefusal: 'at-once' });
    const callback = vi.fn(async () => {});
    await expect(withTransaction(runtime, callback, { startTimeout })).rejects.toMatchObject({
      code: 'RUNTIME.INVALID_TRANSACTION_START_TIMEOUT',
    });
    expect(driver.acquireConnection).not.toHaveBeenCalled();
    expect(callback).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    await runtime.close();
  },
);

it.each(['resolve', 'reject'] as const)(
  'expires acquisition, never enters the callback, and contains its late %s',
  async (settlement) => {
    const acquisition = deferred();
    const { runtime, driver, events } = createSetup({ closeRefusal: 'at-once' });
    const physical = await driver.acquireConnection();
    vi.mocked(driver.acquireConnection).mockImplementation(async () => {
      await acquisition.promise;
      return physical;
    });
    const callback = vi.fn(async () => 42);
    let outcome: unknown;
    const run = withTransaction(runtime, callback, { startTimeout: 10 }).catch((error: unknown) => {
      outcome = error;
    });
    try {
      await vi.advanceTimersByTimeAsync(10);
      expect(outcome).toMatchObject({
        code: 'RUNTIME.TRANSACTION_START_TIMEOUT',
        details: { startTimeout: 10 },
      });
      expect(callback).not.toHaveBeenCalled();
      expect(names(events)).not.toContain('release');
      expect(names(events)).not.toContain('destroy');
    } finally {
      if (settlement === 'reject') acquisition.reject(new Error('late acquisition failure'));
      else acquisition.resolve();
      await run;
      await runtime.close();
    }
    expect(callback).not.toHaveBeenCalled();
    expect(names(events).filter((name) => name === 'release')).toHaveLength(
      settlement === 'resolve' ? 1 : 0,
    );
    expect(names(events)).not.toContain('begin');
    expect(names(events)).not.toContain('destroy');
    expect(vi.getTimerCount()).toBe(0);
  },
);

it('expires a start hook without sending BEGIN when the hook eventually returns', async () => {
  const entered = deferred();
  const resume = deferred();
  const { runtime, events } = createSetup({
    closeRefusal: 'at-once',
    middleware: [
      {
        name: 'held-start',
        async activityStarted(activity) {
          if (activity.kind !== 'transaction') return;
          entered.resolve();
          await resume.promise;
        },
      },
    ],
  });
  const callback = vi.fn(async () => {});
  let outcome: unknown;
  const run = withTransaction(runtime, callback, { startTimeout: 10 }).catch((error: unknown) => {
    outcome = error;
  });
  try {
    await entered.promise;
    await vi.advanceTimersByTimeAsync(10);
    expect(outcome).toMatchObject({ code: 'RUNTIME.TRANSACTION_START_TIMEOUT' });
    expect(names(events).filter((name) => name === 'release')).toHaveLength(1);
    expect(names(events)).not.toContain('begin');
  } finally {
    resume.resolve();
    await run;
    await runtime.close();
  }
  expect(callback).not.toHaveBeenCalled();
  expect(names(events)).not.toContain('begin');
  expect(names(events)).not.toContain('destroy');
  expect(vi.getTimerCount()).toBe(0);
});

it('destroys a connection whose BEGIN expired and never commits a late BEGIN', async () => {
  const entered = deferred();
  const resume = deferred();
  const { runtime, driver, events } = createSetup({ closeRefusal: 'at-once' });
  const physical = await driver.acquireConnection();
  const begin = vi.mocked(physical.beginTransaction).getMockImplementation();
  if (begin === undefined) throw new Error('Missing BEGIN fixture');
  vi.mocked(physical.beginTransaction).mockImplementation(async (options) => {
    entered.resolve();
    await resume.promise;
    return begin(options);
  });
  const callback = vi.fn(async () => {});
  let outcome: unknown;
  const run = withTransaction(runtime, callback, { startTimeout: 10 }).catch((error: unknown) => {
    outcome = error;
  });
  try {
    await entered.promise;
    await vi.advanceTimersByTimeAsync(10);
    expect(outcome).toMatchObject({ code: 'RUNTIME.TRANSACTION_START_TIMEOUT' });
    expect(names(events).filter((name) => name === 'destroy')).toHaveLength(1);
    expect(names(events)).not.toContain('release');
  } finally {
    resume.resolve();
    await run;
    await runtime.close();
  }
  expect(callback).not.toHaveBeenCalled();
  expect(names(events)).not.toContain('commit');
  expect(names(events)).not.toContain('rollback');
  expect(vi.getTimerCount()).toBe(0);
});

it('shares one monotonic startup budget across acquisition and BEGIN', async () => {
  const acquisition = deferred();
  const beginning = deferred();
  const acquired = deferred();
  const begun = deferred();
  const { runtime, driver, events } = createSetup({ closeRefusal: 'at-once' });
  const physical = await driver.acquireConnection();
  vi.mocked(driver.acquireConnection).mockImplementation(async () => {
    acquired.resolve();
    await acquisition.promise;
    return physical;
  });
  const begin = vi.mocked(physical.beginTransaction).getMockImplementation();
  if (begin === undefined) throw new Error('Missing BEGIN fixture');
  vi.mocked(physical.beginTransaction).mockImplementation(async (options) => {
    begun.resolve();
    await beginning.promise;
    return begin(options);
  });
  const callback = vi.fn(async () => {});
  let outcome: unknown;
  const run = withTransaction(runtime, callback, { startTimeout: 10 }).catch((error: unknown) => {
    outcome = error;
  });
  try {
    await acquired.promise;
    await vi.advanceTimersByTimeAsync(6);
    acquisition.resolve();
    await begun.promise;
    await vi.advanceTimersByTimeAsync(4);
    expect(outcome).toMatchObject({ code: 'RUNTIME.TRANSACTION_START_TIMEOUT' });
  } finally {
    acquisition.resolve();
    beginning.resolve();
    await run;
    await runtime.close();
  }
  expect(callback).not.toHaveBeenCalled();
  expect(names(events).filter((name) => name === 'destroy')).toHaveLength(1);
  expect(vi.getTimerCount()).toBe(0);
});

it('checks monotonic startup time before BEGIN when the timer has not run', async () => {
  const { runtime, events } = createSetup({
    closeRefusal: 'at-once',
    middleware: [
      {
        name: 'slow-synchronous-start',
        async activityStarted(activity) {
          if (activity.kind === 'transaction') vi.spyOn(performance, 'now').mockReturnValue(20);
        },
      },
    ],
  });
  const callback = vi.fn(async () => {});
  await expect(withTransaction(runtime, callback, { startTimeout: 10 })).rejects.toMatchObject({
    code: 'RUNTIME.TRANSACTION_START_TIMEOUT',
  });
  expect(callback).not.toHaveBeenCalled();
  expect(names(events)).not.toContain('begin');
  expect(names(events).filter((name) => name === 'release')).toHaveLength(1);
  expect(vi.getTimerCount()).toBe(0);
  await runtime.close();
});

it('starts the independent execution budget after BEGIN and stops startup timing', async () => {
  const entered = deferred();
  const resume = deferred();
  const { runtime, events } = createSetup({ closeRefusal: 'at-once' });
  const run = withTransaction(
    runtime,
    async () => {
      entered.resolve();
      await resume.promise;
      return 42;
    },
    { startTimeout: 10, timeout: 100 },
  );
  await entered.promise;
  await vi.advanceTimersByTimeAsync(20);
  resume.resolve();
  await expect(run).resolves.toBe(42);
  expect(names(events).filter((name) => ['commit', 'release', 'destroy'].includes(name))).toEqual([
    'commit',
    'release',
  ]);
  expect(vi.getTimerCount()).toBe(0);
  await runtime.close();
});

it('evicts a hung marker lease when its last waiting transaction expires', async () => {
  const entered = deferred();
  const resume = deferred();
  const { runtime, events } = createSetup({
    closeRefusal: 'at-once',
    readMarker: async () => {
      entered.resolve();
      await resume.promise;
      return { kind: 'absent' };
    },
  });
  const callback = vi.fn(async () => {});
  const run = withTransaction(runtime, callback, { startTimeout: 10 });
  const rejected = expect(run).rejects.toMatchObject({ code: 'RUNTIME.TRANSACTION_START_TIMEOUT' });
  try {
    await entered.promise;
    await vi.advanceTimersByTimeAsync(10);
    await rejected;
    expect(callback).not.toHaveBeenCalled();
    expect(names(events).filter((name) => name === 'destroy')).toHaveLength(1);
    let closed = false;
    const closing = runtime.close().then(() => {
      closed = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(closed).toBe(true);
    await closing;
  } finally {
    resume.resolve();
    await runtime.close();
  }
  expect(names(events)).not.toContain('begin');
  expect(names(events)).not.toContain('release');
});

it('keeps a shared marker alive for a transaction whose admission budget remains', async () => {
  const entered = deferred();
  const resume = deferred();
  const readMarker = vi.fn(async () => {
    entered.resolve();
    await resume.promise;
    return { kind: 'absent' as const };
  });
  const { runtime, events } = createSetup({ closeRefusal: 'at-once', readMarker });
  const expiredCallback = vi.fn(async () => {});
  const expired = withTransaction(runtime, expiredCallback, { startTimeout: 10 });
  const rejected = expect(expired).rejects.toMatchObject({
    code: 'RUNTIME.TRANSACTION_START_TIMEOUT',
  });
  await entered.promise;
  const admitted = withTransaction(runtime, async () => 42, { startTimeout: 100 });
  await vi.advanceTimersByTimeAsync(10);
  await rejected;
  expect(names(events)).not.toContain('destroy');
  resume.resolve();
  await expect(admitted).resolves.toBe(42);
  expect(expiredCallback).not.toHaveBeenCalled();
  expect(readMarker).toHaveBeenCalledTimes(1);
  expect(names(events).filter((name) => name === 'begin')).toHaveLength(1);
  await runtime.close();
});
