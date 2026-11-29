import type { ActivityEndedResult } from '@internal/framework-components/runtime';
import { describe, expect, it } from 'vitest';
import { cacheAnnotation } from '../src/cache-annotation';
import { createCacheMiddleware } from '../src/cache-middleware';
import { makeCall, makeCtx, spyStore } from './middleware-fixtures';

describe('createCacheMiddleware — an ended result of a kind a later release adds', () => {
  it('stores nothing for a kind without a hyphen, because ClientActivityKind is `${string}-${string}` and so every client kind has one', async () => {
    const store = spyStore();
    const mw = createCacheMiddleware({ store });
    const call = makeCall({ cache: cacheAnnotation({}) });
    const ctx = makeCtx();

    await mw.intercept!.onActivity!(call, ctx);
    const later = { kind: 'connection', outcome: 'succeeded', source: 'client', result: [1] };
    await mw.activityEnded!(call, later as unknown as ActivityEndedResult, ctx);

    expect(store.inner.get('call-hash')).toBeUndefined();
  });
});
