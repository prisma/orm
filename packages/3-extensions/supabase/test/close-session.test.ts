import type { FutureCase } from '@internal/utils/types';
import { expect, it, vi } from 'vitest';
import { closeSession } from '../src/runtime/close-session';

const LATER = 'later' as unknown as FutureCase;
const failure = new Error('failed');

it.each([
  ['released', { outcome: 'succeeded' }, [[]], []],
  ['released', { outcome: 'stopped' }, [[]], []],
  ['destroyed', { outcome: 'failed', error: failure }, [], [[failure]]],
  ['destroyed', { outcome: LATER }, [], [[expect.any(Error)]]],
] as const)('a session is %s after %o', async (_what, end, released, destroyed) => {
  const session = { release: vi.fn(async () => {}), destroy: vi.fn(async () => {}) };

  await closeSession(session, end);

  expect({ released: session.release.mock.calls, destroyed: session.destroy.mock.calls }).toEqual({
    released,
    destroyed,
  });
});
