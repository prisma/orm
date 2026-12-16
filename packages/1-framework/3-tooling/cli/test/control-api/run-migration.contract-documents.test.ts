import { buildFabricatedMigrationEdge } from '@internal/migration-tools/aggregate-planning';
import { describe, expect, it } from 'vitest';
import { APP_HASH, runnerEdgesFor } from './run-migration-harness';

class TableStorage {
  readonly storageHash = APP_HASH;
  readonly tables = { user: { columns: { id: { nativeType: 'int4' } } } };
}

const contractBuiltInMemory = {
  targetFamily: 'sql',
  target: 'postgres',
  profileHash: 'sha256:profile',
  roots: {},
  domain: { models: {} },
  storage: new TableStorage(),
  extensions: {},
  requiredCapabilities: [],
  meta: {},
};

const storedDocument = {
  formatVersion: 1,
  targetFamily: 'sql',
  target: 'postgres',
  storage: { storageHash: APP_HASH, tables: {} },
};

function edgeTo(destinationContractJson: unknown) {
  return buildFabricatedMigrationEdge({
    currentSignatureStorageHash: null,
    destinationStorageHash: APP_HASH,
    operationCount: 0,
    destinationContractJson,
  });
}

describe('runMigration, destination contracts', () => {
  it('hands the runner a contract built in memory as its contract document', async () => {
    const [edge] = (await runnerEdgesFor([edgeTo(contractBuiltInMemory)], 'where-readable')) ?? [];
    expect(edge).toEqual({
      ...edgeTo(undefined),
      destinationContractJson: {
        formatVersion: 1,
        targetFamily: 'sql',
        target: 'postgres',
        profileHash: 'sha256:profile',
        roots: {},
        domain: { models: {} },
        storage: {
          storageHash: APP_HASH,
          tables: { user: { columns: { id: { nativeType: 'int4' } } } },
        },
        extensions: {},
        requiredCapabilities: [],
        meta: {},
      },
    });
  });

  it('refuses a contract built in memory whose document hashes to another contract than the edge', async () => {
    const edge = buildFabricatedMigrationEdge({
      currentSignatureStorageHash: null,
      destinationStorageHash: 'b'.repeat(64),
      operationCount: 0,
      destinationContractJson: contractBuiltInMemory,
    });

    await expect(runnerEdgesFor([edge], 'where-readable')).rejects.toThrow(
      `The contract to store for ${'b'.repeat(64)} serialized to a document whose storage hash is ${APP_HASH}.`,
    );
  });

  it('hands the runner a stored contract document as it is', async () => {
    const edges = (await runnerEdgesFor([edgeTo(storedDocument)], 'every')) ?? [];
    expect(edges).toEqual([edgeTo(storedDocument)]);
  });

  it('hands the runner no contract when the run stores none', async () => {
    const edges = (await runnerEdgesFor([edgeTo(contractBuiltInMemory)], 'none')) ?? [];
    expect(edges).toEqual([edgeTo(undefined)]);
    expect(edges[0]).not.toHaveProperty('destinationContractJson');
  });
});
