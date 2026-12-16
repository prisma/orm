import citext from '@internal/extension-citext/control';
import pgvector from '@internal/extension-pgvector/control';
import postgis from '@internal/extension-postgis/control';
import { createSnapshotContentVerifier } from '@internal/migration-tools/contract-snapshot-store';
import { normalizeSqlStorage } from '@internal/sql-contract/normal-form';
import { describe, expect, it } from 'vitest';

const verifier = createSnapshotContentVerifier(normalizeSqlStorage);

describe.each([pgvector, postgis, citext])('the extension $id', (extension) => {
  const migrations = extension.contractSpace?.migrations ?? [];

  it('has migrations', () => {
    expect(migrations.length).toBeGreaterThan(0);
  });

  it.each(migrations.map((pkg) => [pkg.dirName, pkg] as const))(
    'ships the contract %s ends at, whose storage hashes to its to hash',
    (_, pkg) => {
      expect(pkg.endContractJson).toMatchObject({ storage: { storageHash: pkg.metadata.to } });
      expect(() =>
        verifier.assertSnapshotContentMatches(pkg.endContractJson, pkg.metadata.to, pkg.dirName),
      ).not.toThrow();
    },
  );
});
