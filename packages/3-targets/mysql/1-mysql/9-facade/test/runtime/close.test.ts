import { startActivityOn } from '@internal/sql-runtime';
import { describe, expect, it } from 'vitest';
import mysql from '../../src/exports/runtime';
import { contractFromJson } from '../../src/exports/static';
import type { Contract } from '../fixtures/generated/contract.d';
import contractJson from '../fixtures/generated/contract.json' with { type: 'json' };

declare module '@internal/framework-components/runtime' {
  interface ClientActivityRegistry {
    'mysql-close-call': { result: unknown };
  }
}

const contract = contractFromJson<Contract>(contractJson);
const testCall = { kind: 'mysql-close-call', contentHash: async () => 'call' } as const;

async function stillPending(promise: Promise<unknown>): Promise<boolean> {
  const pending = Symbol('pending');
  const winner = await Promise.race([
    promise.then(
      () => undefined,
      () => undefined,
    ),
    new Promise((resolve) => setTimeout(resolve, 0, pending)),
  ]);
  return winner === pending;
}

describe('mysql close()', () => {
  it('closes through the runtime, so it waits for an activity open on db.runtime() to end', async () => {
    const db = mysql({ contract });
    const call = await startActivityOn(db.runtime(), testCall);

    const closing = db.close();
    const pendingWhileOpen = await stillPending(closing);
    await call.end({ outcome: 'succeeded', result: undefined });

    expect(pendingWhileOpen).toBe(true);
    await expect(closing).resolves.toBeUndefined();
  });
});
