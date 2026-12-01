import type {
  ControlAdapterInstance,
  ControlFamilyInstance,
  TargetMigrationsCapability,
} from '@internal/framework-components/control';
import type { FutureCase } from '@internal/utils/types';
import { createSqlContract } from '@repo/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { createContractSpaceAggregate } from '../../src/aggregate/aggregate';
import { planMigration } from '../../src/aggregate/planner';
import { EMPTY_CONTRACT_HASH } from '../../src/constants';
import { createAttestedPackage, makeAggregateContractSpace } from '../fixtures';

const LATER = 'later' as unknown as FutureCase;

vi.mock('../../src/aggregate/strategies/resolve-recorded-path', () => ({
  resolveRecordedPath: () => ({ kind: LATER }),
}));

describe('planMigration for a recorded-path outcome a later release adds', () => {
  it('treats an outcome its own release cannot produce as a bug', async () => {
    const extension = makeAggregateContractSpace({
      spaceId: 'cipherstash',
      contract: createSqlContract({ target: 'postgres' }),
      headRef: { hash: 'cipher-head', invariants: [] },
      packages: [createAttestedPackage('20260101T0000_init', { from: null, to: 'cipher-head' })],
    });
    const aggregate = createContractSpaceAggregate({
      targetId: 'postgres',
      app: makeAggregateContractSpace({
        spaceId: 'app',
        contract: createSqlContract({ target: 'postgres' }),
        headRef: { hash: EMPTY_CONTRACT_HASH, invariants: [] },
        packages: [],
      }),
      extensions: [extension],
      checkIntegrity: () => [],
    });
    const migrations = {
      createPlanner: () => ({
        plan: () => {
          throw new Error('not used');
        },
        emptyMigration: () => {
          throw new Error('not used');
        },
      }),
      createRunner: () => {
        throw new Error('not used');
      },
      contractToSchema: () => ({ tables: {} }),
    } as unknown as TargetMigrationsCapability<
      'sql',
      'postgres',
      ControlFamilyInstance<'sql', unknown>
    >;

    await expect(
      planMigration({
        aggregate,
        currentDBState: { signaturesBySpaceId: new Map(), schemaIntrospection: { tables: {} } },
        adapter: {} as unknown as ControlAdapterInstance<'sql', 'postgres'>,
        migrations,
        frameworkComponents: [],
        callerPolicy: { ignoreGraphFor: new Set(['app']) },
        operationPolicy: { allowedOperationClasses: ['additive'] },
        appSpace: { fromContract: null, statements: [] },
        storageNameOf: (operation) => operation.id,
        accessChangesOf: () => [],
      }),
    ).rejects.toThrow('Resolving a recorded path gave an outcome of kind "later".');
  });
});
