import { describe, expect, it } from 'vitest';
import { UnansweredStatements } from '../src/unanswered-statements';

async function isSettled(work: Promise<void>): Promise<boolean> {
  let settled = false;
  void work.then(() => {
    settled = true;
  });
  for (let turn = 0; turn < 10; turn++) await undefined;
  return settled;
}

describe('UnansweredStatements', () => {
  it('waits for the statements that are unanswered at the call, and for no later one', async () => {
    const statements = new UnansweredStatements();
    const first = statements.begin();
    const second = statements.begin();
    const answered = statements.answered();
    statements.begin();

    first();
    expect(await isSettled(answered)).toBe(false);
    second();
    expect(await isSettled(answered)).toBe(true);
    expect(statements.active).toBe(true);
  });

  it('counts an answer once', async () => {
    const statements = new UnansweredStatements();
    const first = statements.begin();
    statements.begin();
    const answered = statements.answered();

    first();
    first();
    expect(await isSettled(answered)).toBe(false);
  });

  it('has nothing to wait for without a statement', async () => {
    const statements = new UnansweredStatements();
    expect(statements.active).toBe(false);
    expect(await isSettled(statements.answered())).toBe(true);
  });
});
