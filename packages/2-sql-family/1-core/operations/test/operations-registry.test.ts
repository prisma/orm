import { describe, expect, it } from 'vitest';
import {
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
        message: `Package "acme" provides the query operation "${name}", which is the name of a built-in function or field method. Rename the operation in "acme"; an extension avoids this by giving its operations a prefix of its own.`,
        meta: { operation: name, packages: ['acme'] },
      }),
    );
  });
});
