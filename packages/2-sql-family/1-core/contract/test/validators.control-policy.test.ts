import { UNBOUND_NAMESPACE_ID } from '@internal/framework-components/ir';
import { createContract } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import type { SqlStorage } from '../src/types';
import { validateSqlContractFully } from '../src/validators';

const contract = createContract<SqlStorage>({
  storage: {
    namespaces: {
      [UNBOUND_NAMESPACE_ID]: {
        id: UNBOUND_NAMESPACE_ID,
        kind: 'test-sql-namespace',
        entries: { table: {} },
      },
    },
  },
});

describe('validateSqlContractFully and the control policy', () => {
  it.each(['managed', 'tolerated', 'external', 'observed'])('reads a %s default', (policy) => {
    expect(validateSqlContractFully({ ...contract, defaultControlPolicy: policy })).toMatchObject({
      defaultControlPolicy: policy,
    });
  });

  it('refuses a policy this release does not know, naming it', () => {
    expect(() =>
      validateSqlContractFully({ ...contract, defaultControlPolicy: 'archived' }),
    ).toThrow(/archived/);
  });
});
