import type { ActivityEndedResult } from '@internal/framework-components/runtime';
import { describe, expect, it } from 'vitest';
import { cacheAnnotation } from '../src/cache-annotation';
import { createCacheMiddleware } from '../src/cache-middleware';
import { makeCall, makeCtx, spyStore } from './middleware-fixtures';

describe('createCacheMiddleware — an ended result of a kind a later release adds', () => {
  it('stores nothing for a kind that is neither a statement nor a client activity', async () => {
    const store = spyStore();
    const mw = createCacheMiddleware({ store });
    const call = makeCall({ cache: cacheAnnotation({}) });
    const ctx = makeCtx();

    await mw.intercept!.onActivity!(call, ctx);
    const later = { kind: 'connection', outcome: 'succeeded', source: 'client', result: [1] };
    await mw.activityEnded!(call, later as unknown as ActivityEndedResult, ctx);

    expect(store.inner.get('call-hash')).toBeUndefined();
  });

  it('neither serves nor stores a client kind it does not support, such as one a later release adds', async () => {
    const store = spyStore();
    store.inner.set('call-hash', { kind: 'call-result', result: { id: 1 } });
    const mw = createCacheMiddleware({ store });
    const call = { ...makeCall({ cache: cacheAnnotation({}) }), kind: 'client-something' } as const;
    const ctx = makeCtx();

    const intercepted = await mw.intercept!.onActivity!(call, ctx);
    store.inner.delete('call-hash');
    await mw.activityEnded!(
      call,
      { kind: 'client-something', outcome: 'succeeded', source: 'client', result: [1] },
      ctx,
    );

    expect({ intercepted, stored: store.inner.get('call-hash') }).toEqual({
      intercepted: undefined,
      stored: undefined,
    });
  });
});
