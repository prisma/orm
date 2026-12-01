import { describe, expect, it } from 'vitest';
import {
  assertExtensionAggregatesBesideQueryOperations,
  createSqlOperationRegistry,
  reservedQueryOperationNames,
  type SqlOperationDescriptor,
} from '../src/index';

describe('SqlOperationRegistry', () => {
  const noopImpl = () => ({ returnType: { codecId: 'pg/bool@1', nullable: false } });

  const descriptor = (overrides?: Partial<SqlOperationDescriptor>): SqlOperationDescriptor => ({
    self: { codecId: 'pg/vector@1' },
    impl: noopImpl,
    ...overrides,
  });

  it('keys operations by name and codec', () => {
    const registry = createSqlOperationRegistry();
    registry.register('cosineDistance', descriptor(), 'pgvector');
    registry.register('l2Distance', descriptor({ self: { traits: ['order'] } }), 'pgvector');

    const settled = registry.settle([{ codecId: 'pg/int4@1', traits: ['equality', 'order'] }]);
    expect({
      byCodecId: [...settled.byCodecId].map(([codecId, ops]) => [codecId, [...ops.keys()]]),
      byName: [...settled.byName.keys()],
    }).toEqual({
      byCodecId: [
        ['pg/vector@1', ['cosineDistance']],
        ['pg/int4@1', ['l2Distance']],
      ],
      byName: ['cosineDistance', 'l2Distance'],
    });
  });

  it.each([...reservedQueryOperationNames])('refuses an operation named %s', (name) => {
    const registry = createSqlOperationRegistry();

    expect(() => registry.register(name, descriptor(), 'acme')).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.PACK_CONTRIBUTION_INVALID',
        message: `Package "acme" provides the query operation "${name}", which is the name of a built-in function, field method or aggregate. Rename the operation in "acme"; an extension avoids this by giving its operations a prefix of its own.`,
        meta: { operation: name, packages: ['acme'] },
      }),
    );
  });
});

describe('an extension aggregate beside a query operation of its name', () => {
  it('is refused when the two come from different packages', () => {
    expect(() =>
      assertExtensionAggregatesBesideQueryOperations(
        [{ name: 'median', contributorId: 'acme' }],
        [{ name: 'median', contributorId: 'postgres' }],
      ),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.PACK_CONTRIBUTION_INVALID',
        message:
          'Package "acme" provides the aggregate operation "median" and package "postgres" the query operation "median", which share fns.median where a query aggregates. Compose only one of these packages, or rename the operation in one of them; an extension avoids this by giving its operations a prefix of its own.',
        meta: { operation: 'median', packages: ['acme', 'postgres'] },
      }),
    );
  });

  it('is kept when one package provides both', () => {
    expect(() =>
      assertExtensionAggregatesBesideQueryOperations(
        [{ name: 'median', contributorId: 'acme' }],
        [{ name: 'median', contributorId: 'acme' }],
      ),
    ).not.toThrow();
  });
});
