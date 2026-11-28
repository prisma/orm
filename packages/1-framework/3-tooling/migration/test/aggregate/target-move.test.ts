import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import type { Contract } from '@internal/contract/types';
import { profileHash } from '@internal/contract/types';
import { UNBOUND_NAMESPACE_ID } from '@internal/framework-components/ir';
import { createSqlContract } from '@repo/test-utils';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadContractSpaceAggregate } from '../../src/aggregate/loader';
import { emitContractSpaceArtifacts } from '../../src/emit-contract-space-artifacts';

function contractFor(target: string, table: string): Contract {
  return createSqlContract({
    target,
    storage: {
      namespaces: {
        [UNBOUND_NAMESPACE_ID]: {
          id: UNBOUND_NAMESPACE_ID,
          entries: { table: { [table]: { columns: { id: {} } } } },
        },
      },
    },
  });
}

const mysqlExtension = contractFor('mysql', 'vector_index');
const mariadbExtension: Contract = {
  ...contractFor('mariadb', 'vector_index'),
  profileHash: profileHash('mariadb-capabilities'),
};

describe('a project that moves from MySQL to MariaDB with an extension contract space', () => {
  let migrationsDir: string;

  beforeEach(async () => {
    migrationsDir = await mkdtemp(join(tmpdir(), 'target-move-'));
  });

  afterEach(async () => {
    await rm(migrationsDir, { recursive: true, force: true });
  });

  const emitExtension = (contract: Contract) =>
    emitContractSpaceArtifacts(migrationsDir, 'vectors', {
      contract: { formatVersion: 1, ...contract },
      contractDts: 'export type Contract = unknown;\n',
      headRef: { hash: contract.storage.storageHash, invariants: [] },
    });

  it('keeps the extension head at the same storage hash', () => {
    expect(mariadbExtension.storage.storageHash).toBe(mysqlExtension.storage.storageHash);
  });

  it('reads the extension space as the installed MariaDB contract once it is emitted again', async () => {
    await emitExtension(mysqlExtension);
    await emitExtension(mariadbExtension);

    const aggregate = await loadContractSpaceAggregate({
      migrationsDir,
      deserializeContract: (json) => json as Contract,
      appContract: contractFor('mariadb', 'user'),
    });

    const [space] = aggregate.extensions;
    expect({
      target: space?.contract().target,
      profileHash: space?.contract().profileHash,
      targetMismatches: aggregate
        .checkIntegrity({ checkContracts: true })
        .filter((violation) => violation.kind === 'targetMismatch'),
    }).toEqual({ target: 'mariadb', profileHash: 'mariadb-capabilities', targetMismatches: [] });
  });
});
