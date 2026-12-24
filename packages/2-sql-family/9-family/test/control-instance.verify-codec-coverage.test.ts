import { UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import type { SqlControlDriverInstance } from '@internal/sql-contract/types';
import { blindCast } from '@internal/utils/casts';
import { describe, expect, it, vi } from 'vitest';
import { StorageView } from '../../1-core/contract/src/types';
import { createTestSqlNamespace } from '../../1-core/contract/test/test-support';
import type { SqlControlAdapter } from '../src/core/control-adapter';
import { createSqlFamilyInstance } from '../src/core/control-instance';
import { buildContract, makeStack } from './control-instance-stack.helpers';

// No component lists its codecs for this check yet, so the real function returns none and the check is skipped.
vi.mock('../src/core/verify', () => ({ collectSupportedCodecTypeIds: () => ['pg/text@1'] }));

const driver = blindCast<SqlControlDriverInstance<string>, 'the stub adapter never uses it'>({});

describe('verify and the codecs of a contract', () => {
  it('reports a codec no component lists when only the column of a view uses it', async () => {
    const instance = createSqlFamilyInstance(
      makeStack({
        createAdapter: () =>
          blindCast<SqlControlAdapter<string>, 'the stub implements only readSignature'>({
            familyId: 'sql',
            targetId: 'postgres',
            readSignature: async () => null,
          }),
      }),
    );
    const contract = buildContract();
    const column = { dataType: 'ext/tags', codecId: 'ext/tags@1', nullable: false };
    const withView = {
      ...contract,
      storage: {
        ...contract.storage,
        namespaces: {
          [UNBOUND_NAMESPACE_ID]: createTestSqlNamespace({
            id: UNBOUND_NAMESPACE_ID,
            entries: {
              table: {},
              view: { totals: new StorageView({ columns: { tags: column }, control: 'external' }) },
            },
          }),
        },
      },
    };

    const result = await instance.verify({
      driver,
      contract: withView,
      expectedTargetId: 'postgres',
      contractPath: 'contract.json',
    });
    expect(result.missingCodecs).toEqual(['ext/tags@1']);
  });
});
