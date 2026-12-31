import { afterEach, describe, expect, it, vi } from 'vitest';
import { UnansweredStatements } from '../src/unanswered-statements';
import { deferred } from './closed-runtime-stub';

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

async function isSettled(work: Promise<unknown>): Promise<boolean> {
  let settled = false;
  void work.then(() => {
    settled = true;
  });
  await nextTurn();
  await nextTurn();
  return settled;
}

/** A statement that has reached the driver. */
function sent(statements: UnansweredStatements) {
  const statement = statements.begin();
  statement.send(() => undefined, log);
  return statement;
}

describe('UnansweredStatements', () => {
  afterEach(() => {
    vi.useRealTimers();
    log.warn.mockClear();
  });

  it('waits for the statements that are unanswered at the call, and for no later one', async () => {
    const statements = new UnansweredStatements();
    const first = sent(statements);
    const second = sent(statements);
    const settled = statements.settleBefore(undefined);
    sent(statements);

    first.recordAnswer();
    first.recordAnswer();
    expect(await isSettled(settled)).toBe(false);
    second.recordAnswer();
    expect(await isSettled(settled)).toBe(true);
    expect(statements.active).toBe(true);
  });

  it('has nothing to wait for without a statement', async () => {
    const statements = new UnansweredStatements();
    expect(statements.active).toBe(false);
    expect(await isSettled(statements.settleBefore(undefined))).toBe(true);
  });

  it('waits for a statement that reaches the driver within a turn of the event loop', async () => {
    const statements = new UnansweredStatements();
    const statement = statements.begin();
    const settled = statements.settleBefore(new Promise(() => {}));
    await undefined;
    statement.send(() => undefined, log);

    expect(await isSettled(settled)).toBe(false);
    statement.recordAnswer();
    expect(await isSettled(settled)).toBe(true);
  });

  it('sends a later one only when a transaction with a callback has ended, and each other one too', async () => {
    const statements = new UnansweredStatements();
    const late = statements.begin();
    const [first, second] = [deferred(), deferred()];
    await statements.settleBefore(first.promise);

    const answer = Promise.resolve(late.send(() => 'sent', log));
    await statements.settleBefore(second.promise);
    first.resolve();
    expect(await isSettled(answer)).toBe(false);
    second.resolve();
    expect(await answer).toBe('sent');
  });

  it('sends a later one at once when the caller ends the transaction', async () => {
    const statements = new UnansweredStatements();
    const late = statements.begin();
    await statements.settleBefore(undefined);
    expect(late.send(() => 'sent', log)).toBe('sent');
  });

  it('logs once that a statement has waited for long', async () => {
    const statements = new UnansweredStatements();
    const late = statements.begin();
    const ended = deferred();
    await statements.settleBefore(ended.promise);
    vi.useFakeTimers();

    const answer = Promise.resolve(late.send(() => 'sent', log));
    await vi.advanceTimersByTimeAsync(4000);
    expect(log.warn).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(log.warn).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ event: 'runtime.statement.waiting-for-nested-transaction' }),
    );
    ended.resolve();
    expect(await answer).toBe('sent');
  });
});
