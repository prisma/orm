import type { SqlTransaction } from '@internal/sql-relational-core/ast';
import { describe, expect, it, vi } from 'vitest';
import { deferred } from './closed-runtime-stub';
import { createSetup, rawPlan } from './transaction-activity-fixtures';

const nextTurns = async () => {
  for (let turn = 0; turn < 3; turn++) await new Promise((resolve) => setImmediate(resolve));
};
const late = rawPlan('late');

/** A held connection with a middleware that keeps the statement `late` back until `sendLate()`. Its database answers in the order in which it gets things: at once, or after `hold()` only when `answerAll()` says so. It refuses what `refuseNext` names. */
async function heldConnection() {
  const [entered, send] = [deferred(), deferred()];
  const setup = createSetup({
    middleware: [
      {
        name: 'slow',
        familyId: 'sql',
        async beforeEncode({ sql }) {
          if (sql !== late.sql) return;
          entered.resolve();
          await send.promise;
        },
      },
    ],
  });
  const driverConnection = await setup.driver.acquireConnection();
  const waiting: (() => void)[] = [];
  let held = false;
  const refusals: string[] = [];
  const answer = async <T>(name: string, value: T): Promise<T> => {
    const refusal = refusals.indexOf(name);
    if (refusal >= 0) refusals.splice(refusal, 1);
    if (held) await new Promise<void>((resolve) => waiting.push(resolve));
    if (refusal >= 0) throw new Error(`${name} refused`);
    return value;
  };
  const execute = () => answer('statement', { affectedRows: 1 });
  const transactionAt = (depth: number): SqlTransaction => ({
    execute,
    query: driverConnection.query,
    commit: () => answer(`commit ${depth}`, undefined),
    rollback: () => answer(`rollback ${depth}`, undefined),
    savepoint: () => answer(`open ${depth + 1}`, transactionAt(depth + 1)),
  });
  vi.mocked(driverConnection.execute).mockImplementation(execute);
  vi.mocked(driverConnection.beginTransaction).mockImplementation(() =>
    answer('open 0', transactionAt(0)),
  );
  const connection = await setup.runtime.connection();
  return {
    connection,
    refuseNext: (name: string) => refusals.push(name),
    hold: () => {
      held = true;
    },
    answerAll: async () => {
      held = false;
      for (let next = waiting.shift(); next !== undefined; next = waiting.shift()) {
        next();
        await nextTurns();
      }
    },
    startLate: async (on: Pick<typeof connection, 'execute'>) => {
      const statement = on.execute(late);
      await entered.promise;
      return { answered: statement };
    },
    sendLate: send.resolve,
    outcomes: () =>
      setup.events
        .map(({ name }) => name)
        .filter((name) => name.startsWith('finalized:statement'))
        .map((name) => name.slice('finalized:statement:'.length)),
  };
}
type Held = Awaited<ReturnType<typeof heldConnection>>;

/** Asks for `count` transactions that the database refuses, while it holds its answers. */
async function beginRefused({ connection, refuseNext, hold }: Held, count = 1) {
  hold();
  const begins: Promise<void>[] = [];
  for (let begin = 0; begin < count; begin++) {
    refuseNext('open 0');
    begins.push(expect(connection.transaction()).rejects.toThrow('open 0 refused'));
    await nextTurns();
  }
  return Promise.all(begins);
}

const levels = [
  ['the transaction', 0],
  ['a savepoint', 1],
  ['a savepoint in a savepoint', 2],
] as const;
const states = [
  ['is being opened', 'open', 'waiting', 'open'],
  ['is being opened, which fails', 'open', 'waiting', 'ended'],
  ['is open', undefined, 'answered', 'open'],
  ['is being committed', 'commit', 'waiting', 'ended'],
  ['is being committed, which fails', 'commit', 'waiting', 'open'],
  ['is being rolled back', 'rollback', 'waiting', 'ended'],
  ['is being rolled back, which fails', 'rollback', 'waiting', 'open'],
  ['was committed', 'commit', 'answered', 'ended'],
  ['could not be committed', 'commit', 'answered', 'open'],
  ['was rolled back', 'rollback', 'answered', 'ended'],
  ['could not be rolled back', 'rollback', 'answered', 'open'],
] as const;
const cases = levels.flatMap(([level, depth]) =>
  states.flatMap(([state, step, answered, result]) =>
    [1, 2].flatMap((begins) =>
      (['while the last BEGIN is under way', 'after the last BEGIN'] as const).map((sent) => {
        const isAnswered = answered === 'answered';
        const onlyOneCouldBeOpen = sent === 'after the last BEGIN' || (isAnswered && begins === 1);
        return {
          level,
          depth,
          state,
          step,
          isAnswered,
          fails: (step === 'open') === (result === 'ended'),
          begins,
          sent,
          // Only the end of the transaction itself proves that the statement ran outside it, and not that of a savepoint.
          expected:
            depth === 0 && result === 'ended' && onlyOneCouldBeOpen ? 'committed' : 'unknown',
        };
      }),
    ),
  ),
);

describe('a statement that started before the transactions on its connection', () => {
  it.each(cases)(
    'is finalized $expected when $level $state, and the statement is sent $sent of $begins that are refused',
    async ({ depth, step, isAnswered, fails, begins, sent, expected }) => {
      const held = await heldConnection();
      const { connection, refuseNext, hold, answerAll } = held;
      const { answered } = await held.startLate(connection);
      const open = () => (level === undefined ? connection.transaction() : level.transaction());
      let level: Awaited<ReturnType<typeof connection.transaction>> | undefined;
      for (let at = 0; at < (step === 'open' ? depth : depth + 1); at++) level = await open();

      if (!isAnswered) hold();
      if (step !== undefined && fails) refuseNext(`${step} ${depth}`);
      const stepping = (step === undefined ? undefined : step === 'open' ? open() : level?.[step]())
        // The outcome of the step is the database's, and the case says what it is.
        ?.then(
          () => {},
          () => {},
        );
      if (isAnswered) await stepping;
      await nextTurns();

      const refused = beginRefused(held, begins);
      for (let begin = 0; begin < begins; begin++) await nextTurns();
      if (sent === 'after the last BEGIN') await answerAll();
      held.sendLate();
      await nextTurns();
      await answerAll();
      await Promise.all([stepping, refused, answered]);

      expect(held.outcomes()).toEqual([expected]);
    },
  );

  it.each(['commit', 'rollback'] as const)(
    'is finalized unknown when the database accepts a further BEGIN beside an open transaction, and both end by %s',
    async (end) => {
      const held = await heldConnection();
      const { answered } = await held.startLate(held.connection);
      const first = await held.connection.transaction();
      held.hold();
      const opening = held.connection.transaction();
      await nextTurns();
      held.sendLate();
      await nextTurns();
      await held.answerAll();
      const second = await opening;
      await answered;
      await second[end]();
      await first[end]();

      expect(held.outcomes()).toEqual(['unknown']);
    },
  );

  it.each(['while it is under way', 'after it'])(
    'keeps its own outcome when it is sent %s, and nothing else than the refused BEGIN is open',
    async (sent) => {
      const held = await heldConnection();
      const { answered } = await held.startLate(held.connection);
      const refused = beginRefused(held);
      await nextTurns();
      if (sent === 'after it') await held.answerAll();
      held.sendLate();
      await nextTurns();
      await held.answerAll();
      await Promise.all([refused, answered]);

      expect(held.outcomes()).toEqual(['committed']);
    },
  );
});

describe('a statement that started in an open transaction', () => {
  it.each([
    ['succeeds', false],
    ['fails', true],
  ])(
    'is finalized unknown when it is sent behind the RELEASE of a savepoint, which %s, and a refused BEGIN',
    async (_result, fails) => {
      const held = await heldConnection();
      const transaction = await held.connection.transaction();
      const { answered } = await held.startLate(held.connection);
      const savepoint = await transaction.transaction();
      held.hold();
      if (fails) held.refuseNext('commit 1');
      const releasing = savepoint.commit().catch(() => savepoint.rollback());
      const refused = beginRefused(held);
      await nextTurns();
      held.sendLate();
      await nextTurns();
      await held.answerAll();
      await Promise.all([releasing, refused, answered]);
      await transaction.commit();

      expect(held.outcomes()).toEqual(['unknown']);
    },
  );

  const outcomeOf = { commit: 'committed', rollback: 'rolled-back' } as const;
  it.each(
    (['commit', 'rollback'] as const).flatMap((end) =>
      (['the transaction', 'a savepoint'] as const).flatMap((level) =>
        [1, 2].flatMap((savepoints) =>
          (['while the last SAVEPOINT is under way', 'after the last SAVEPOINT'] as const).map(
            (sent) => ({ end, level, savepoints, sent, expected: outcomeOf[end] }),
          ),
        ),
      ),
    ),
  )(
    'is finalized $expected with $level in which it started, when it is sent $sent of $savepoints that are refused there',
    async ({ end, level, savepoints, sent, expected }) => {
      const held = await heldConnection();
      const transaction = await held.connection.transaction();
      const own = level === 'a savepoint' ? await transaction.transaction() : transaction;
      const refusal = level === 'a savepoint' ? 'open 2' : 'open 1';
      const { answered } = await held.startLate(own);
      const openRefused = () => {
        held.refuseNext(refusal);
        return expect(own.transaction()).rejects.toThrow(`${refusal} refused`);
      };
      for (let savepoint = 1; savepoint < savepoints; savepoint++) await openRefused();
      held.hold();
      const refused = openRefused();
      await nextTurns();
      if (sent === 'after the last SAVEPOINT') await held.answerAll();
      held.sendLate();
      await nextTurns();
      await held.answerAll();
      await Promise.all([refused, answered]);
      expect(held.outcomes()).toEqual([]);
      await own[end]();
      if (own !== transaction) await transaction.commit();

      expect(held.outcomes()).toEqual([expected]);
    },
  );

  it.each([
    ['unknown', 'connection'],
    ['committed', 'transaction'],
  ] as const)(
    'is finalized %s when it is sent on the %s behind a SAVEPOINT and a BEGIN that are both refused',
    async (expected, sentOn) => {
      const held = await heldConnection();
      const transaction = await held.connection.transaction();
      const { answered } = await held.startLate(
        sentOn === 'connection' ? held.connection : transaction,
      );
      held.hold();
      held.refuseNext('open 1');
      const savepoint = expect(transaction.transaction()).rejects.toThrow('open 1 refused');
      await nextTurns();
      const begin = beginRefused(held);
      await nextTurns();
      held.sendLate();
      await nextTurns();
      await held.answerAll();
      await Promise.all([savepoint, begin, answered]);
      await transaction.commit();

      expect(held.outcomes()).toEqual([expected]);
    },
  );

  it('is finalized unknown when it is sent behind a refused SAVEPOINT in a savepoint that is open', async () => {
    const held = await heldConnection();
    const transaction = await held.connection.transaction();
    const { answered } = await held.startLate(transaction);
    const savepoint = await transaction.transaction();
    held.hold();
    held.refuseNext('open 2');
    const refused = expect(savepoint.transaction()).rejects.toThrow('open 2 refused');
    await nextTurns();
    held.sendLate();
    await nextTurns();
    await held.answerAll();
    await Promise.all([refused, answered]);
    await savepoint.rollback();
    await transaction.commit();

    expect(held.outcomes()).toEqual(['unknown']);
  });

  it.each(['commit', 'rollback'] as const)(
    'is finalized with the %s when nothing overlaps',
    async (end) => {
      const { connection, outcomes } = await heldConnection();
      const transaction = await connection.transaction();
      await transaction.execute(rawPlan('insert'));
      await transaction[end]();

      expect(outcomes()).toEqual([outcomeOf[end]]);
    },
  );
});

describe('a statement that is sent after a transaction on its connection ran out of time', () => {
  async function timedOut() {
    const held = await heldConnection();
    const { answered } = await held.startLate(held.connection);
    const transaction = await held.connection.transaction({ timeout: 10 });
    const untilTimeout = () =>
      vi.waitFor(() => expect(transaction.signal.aborted).toBe(true), { interval: 5 });
    return { held, answered, transaction, untilTimeout };
  }

  it.each([
    ['nobody has rolled that back', false],
    ['a further BEGIN is refused', true],
  ])('is finalized unknown when %s', async (_when, beginsAgain) => {
    const { held, answered, untilTimeout } = await timedOut();
    await untilTimeout();
    const refused = beginsAgain ? beginRefused(held) : undefined;
    await nextTurns();
    held.sendLate();
    await nextTurns();
    await held.answerAll();
    await Promise.all([refused, answered]);

    expect(held.outcomes()).toEqual(['unknown']);
  });

  it('is finalized unknown when it is sent behind a SAVEPOINT that is refused and a ROLLBACK that fails', async () => {
    const { held, answered, transaction, untilTimeout } = await timedOut();
    held.hold();
    held.refuseNext('open 1');
    const savepoint = expect(transaction.transaction()).rejects.toThrow('open 1 refused');
    await untilTimeout();
    held.refuseNext('rollback 0');
    const rollback = expect(transaction.rollback()).rejects.toThrow('rollback 0 refused');
    await nextTurns();
    held.sendLate();
    await nextTurns();
    await held.answerAll();
    await Promise.all([savepoint, rollback, answered]);

    expect(held.outcomes()).toEqual(['unknown']);
  });
});

describe('a statement that starts after a transaction whose COMMIT failed', () => {
  it.each(['commit', 'rollback'] as const)(
    'is finalized committed when a further transaction has begun and ended by %s',
    async (end) => {
      const { connection, refuseNext, outcomes } = await heldConnection();
      const first = await connection.transaction();
      refuseNext('commit 0');
      await expect(first.commit()).rejects.toThrow('commit 0 refused');
      const second = await connection.transaction();
      await second[end]();
      await connection.execute(rawPlan('insert'));

      expect(outcomes()).toEqual(['committed']);
    },
  );
});
