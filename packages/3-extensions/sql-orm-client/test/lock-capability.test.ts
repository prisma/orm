import { soleDomainNamespaceId } from '@internal/contract/types';
import { LockingClause } from '@internal/sql-relational-core/ast';
import { describe, expect, it } from 'vitest';
import { Collection } from '../src/collection';
import { createChainingOrm, PostCollection } from './collection-chaining-fixture';
import { baseContract, createCollectionFor } from './collection-fixtures';
import { createMockRuntime, getTestContext, withCapabilities } from './helpers';

const allFlags = baseContract.requiredCapabilities;

function postsWith<Caps extends Record<string, Record<string, boolean>>>(capabilities: Caps) {
  const contract = withCapabilities(baseContract, capabilities);
  return new Collection(
    { runtime: createMockRuntime(), context: { ...getTestContext(), contract } },
    'Post',
    {
      namespaceId: soleDomainNamespaceId(contract.domain),
    },
  );
}

const capabilityMissing = (method: string, capability: string) =>
  expect.objectContaining({
    name: 'StructuredError',
    code: 'ORM.CAPABILITY_MISSING',
    message: `\`${method}()\` is unavailable: your contract declares no dependency on \`${capability}\`. To enable it, add \`${capability}\` to your contract's required capabilities.`,
    meta: { capability, method },
  });

describe('row-locking methods', () => {
  it.each(['forUpdate', 'forNoKeyUpdate', 'forShare', 'forKeyShare'] as const)(
    '%s appends a clause locking the model table',
    (method) => {
      const { collection } = createCollectionFor('Post');

      expect(collection[method]().state.locking).toEqual([
        LockingClause.of(method, { of: ['posts'] }),
      ]);
    },
  );

  it.each(['forUpdate', 'forNoKeyUpdate', 'forShare', 'forKeyShare'] as const)(
    '%s returns an instance of the receiver class',
    (method) => {
      const { db } = createChainingOrm();

      expect(db.Post[method]()).toBeInstanceOf(PostCollection);
    },
  );

  it('nowait and skipLocked set the wait policy', () => {
    const { collection } = createCollectionFor('Post');

    expect(collection.forUpdate({ nowait: true }).state.locking).toEqual([
      LockingClause.of('forUpdate', { of: ['posts'], waitPolicy: 'nowait' }),
    ]);
    expect(collection.forShare({ skipLocked: true }).state.locking).toEqual([
      LockingClause.of('forShare', { of: ['posts'], waitPolicy: 'skipLocked' }),
    ]);
  });

  it('two calls append two clauses in order', () => {
    const { collection } = createCollectionFor('Post');

    expect(collection.forUpdate().forKeyShare({ skipLocked: true }).state.locking).toEqual([
      LockingClause.of('forUpdate', { of: ['posts'] }),
      LockingClause.of('forKeyShare', { of: ['posts'], waitPolicy: 'skipLocked' }),
    ]);
  });

  it('the lock survives later where, orderBy and limit calls', () => {
    const { collection } = createCollectionFor('Post');
    const locked = collection
      .forUpdate()
      .where((post) => post.views.gt(1))
      .orderBy((post) => post.id.asc())
      .limit(1);

    expect(locked.state.locking).toEqual([LockingClause.of('forUpdate', { of: ['posts'] })]);
  });

  it('nowait with skipLocked throws ORM.ARGUMENT_INVALID', () => {
    const { collection } = createCollectionFor('Post');

    // @ts-expect-error nowait and skipLocked exclude each other
    expect(() => collection.forUpdate({ nowait: true, skipLocked: true })).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message: 'forUpdate() takes nowait or skipLocked, not both',
        meta: { method: 'forUpdate' },
      }),
    );
  });

  describe('capabilities', () => {
    it.each([
      {
        method: 'forUpdate',
        capability: 'db.forUpdate',
        call: () => {
          const posts = postsWith({ ...allFlags, sql: { ...allFlags.sql, forUpdate: false } });
          // @ts-expect-error forUpdate needs db.forUpdate
          return posts.forUpdate();
        },
      },
      {
        method: 'forShare',
        capability: 'db.forShare',
        call: () => {
          const posts = postsWith({ ...allFlags, sql: { ...allFlags.sql, forShare: false } });
          // @ts-expect-error forShare needs db.forShare
          return posts.forShare();
        },
      },
      {
        method: 'forNoKeyUpdate',
        capability: 'db.forNoKeyUpdate',
        call: () => {
          const posts = postsWith({
            ...allFlags,
            postgres: { ...allFlags.postgres, forNoKeyUpdate: false },
          });
          // @ts-expect-error forNoKeyUpdate needs db.forNoKeyUpdate
          return posts.forNoKeyUpdate();
        },
      },
      {
        method: 'forKeyShare',
        capability: 'db.forKeyShare',
        call: () => {
          const posts = postsWith({
            ...allFlags,
            postgres: { ...allFlags.postgres, forKeyShare: false },
          });
          // @ts-expect-error forKeyShare needs db.forKeyShare
          return posts.forKeyShare();
        },
      },
    ])('$method throws without $capability', ({ method, capability, call }) => {
      expect(call).toThrow(capabilityMissing(method, capability));
    });

    it.each(['forUpdate', 'forNoKeyUpdate', 'forShare', 'forKeyShare'] as const)(
      '%s throws without db.lockOf, because the ORM always renders OF',
      (method) => {
        const posts = postsWith({ ...allFlags, sql: { ...allFlags.sql, lockOf: false } });

        // @ts-expect-error every locking method needs db.lockOf
        expect(() => posts[method]()).toThrow(capabilityMissing(method, 'db.lockOf'));
      },
    );

    it('checks the flag in its own group', () => {
      const collection = postsWith({
        ...allFlags,
        sql: { ...allFlags.sql, forUpdate: false },
        postgres: { ...allFlags.postgres, forUpdate: true },
      });

      // @ts-expect-error forUpdate is gated out without db.forUpdate
      expect(() => collection.forUpdate()).toThrow(capabilityMissing('forUpdate', 'db.forUpdate'));
    });

    it('nowait throws without db.lockNowait', () => {
      const collection = postsWith({ ...allFlags, sql: { ...allFlags.sql, lockNowait: false } });

      expect(collection.forUpdate().state.locking).toEqual([
        LockingClause.of('forUpdate', { of: ['posts'] }),
      ]);
      // @ts-expect-error nowait needs db.lockNowait
      expect(() => collection.forUpdate({ nowait: true })).toThrow(
        capabilityMissing('forUpdate', 'db.lockNowait'),
      );
    });

    it('skipLocked throws without db.lockSkipLocked', () => {
      const collection = postsWith({
        ...allFlags,
        sql: { ...allFlags.sql, lockSkipLocked: false },
      });

      expect(collection.forUpdate().state.locking).toEqual([
        LockingClause.of('forUpdate', { of: ['posts'] }),
      ]);
      // @ts-expect-error skipLocked needs db.lockSkipLocked
      expect(() => collection.forUpdate({ skipLocked: true })).toThrow(
        capabilityMissing('forUpdate', 'db.lockSkipLocked'),
      );
    });
  });
});
