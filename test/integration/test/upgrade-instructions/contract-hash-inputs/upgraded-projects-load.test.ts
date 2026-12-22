import { readdirSync, readFileSync } from 'node:fs';
import {
  assertContractHashes,
  type NormalizeStorage,
  type SavedContractHashes,
} from '@internal/contract/hashing';
import type { Contract } from '@internal/contract/types';
import { MongoContractSerializer } from '@internal/family-mongo/ir';
import { loadContractSpaceAggregate } from '@internal/migration-tools/aggregate-loading';
import {
  createSnapshotContentVerifier,
  readContractSnapshotJson,
} from '@internal/migration-tools/contract-snapshot-store';
import {
  readMigrationPackage,
  verifyMigrationHash,
} from '@internal/migration-tools/migration-reading';
import { readRefs } from '@internal/migration-tools/ref-files';
import { normalizeMongoStorage } from '@internal/mongo-contract/normal-form';
import { normalizeSqlStorage } from '@internal/sql-contract/normal-form';
import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { join } from 'pathe';
import { afterAll, describe, expect, it } from 'vitest';
import { runScript as runFormatVersionScript } from '../stored-files-format-version/test-helpers';
import {
  copyDirectory,
  fixturesDir,
  removeWorkDirs,
  runScript as runContractHashInputsScript,
} from './test-helpers';

afterAll(removeWorkDirs);

interface Project {
  readonly name: string;
  readonly contract: string;
  readonly normalizeStorage: NormalizeStorage;
  readonly deserializeContract: (json: unknown) => Contract;
}

const postgres = new PostgresContractSerializer();
const mongo = new MongoContractSerializer();

const projects: readonly Project[] = [
  {
    name: 'postgres-app',
    contract: 'src/prisma/contract.json',
    normalizeStorage: normalizeSqlStorage,
    deserializeContract: (json) => postgres.deserializeContract(json),
  },
  {
    name: 'mongo-app',
    contract: 'src/contract.json',
    normalizeStorage: normalizeMongoStorage,
    deserializeContract: (json) => mongo.deserializeContract(json),
  },
];

describe.each(projects)(
  'the $name project 8.0.0-rc.25 wrote, after the format version and contract hash scripts',
  (project) => {
    const original = join(fixturesDir, 'written-by-8.0.0-rc.25', project.name);
    const root = copyDirectory(original);
    const runs = [runFormatVersionScript(root), runContractHashInputsScript(root)];
    const migrationsDir = join(root, 'migrations');
    const snapshots = readdirSync(join(migrationsDir, 'snapshots')).sort();
    const verifySnapshotContent = createSnapshotContentVerifier(project.normalizeStorage);
    const readContract = (path: string) =>
      project.deserializeContract(JSON.parse(readFileSync(join(root, path), 'utf8')));

    it('was refused before the scripts, for its missing format version', async () => {
      const migrations = join(original, 'migrations');
      const [firstMigration = ''] = readdirSync(join(migrations, 'app')).sort();
      const contractJson = JSON.parse(readFileSync(join(original, project.contract), 'utf8'));
      expect(() => project.deserializeContract(contractJson)).toThrowError(
        expect.objectContaining({ code: 'CONTRACT.FORMAT_VERSION_MISSING' }) as unknown as Error,
      );
      await expect(
        readMigrationPackage(join(migrations, 'app', firstMigration), {
          migrationsDir: migrations,
        }),
      ).rejects.toMatchObject({ code: 'MIGRATION.FORMAT_VERSION_MISSING' });
      await expect(readRefs(join(migrations, 'app/refs'))).rejects.toMatchObject({
        code: 'MIGRATION.FORMAT_VERSION_MISSING',
      });
    });

    it('is upgraded by both scripts', () => {
      expect(runs.map(({ status, stderr }) => ({ status, stderr }))).toEqual([
        { status: 0, stderr: '' },
        { status: 0, stderr: '' },
      ]);
    });

    it('has a contract and snapshots whose hashes are the ones this release computes', () => {
      const contracts = [
        project.contract,
        ...snapshots.map((hash) => `migrations/snapshots/${hash}/contract.json`),
      ].map((name) => {
        const contract = readContract(name);
        return {
          name,
          contract: contract as unknown as SavedContractHashes['contract'],
          storageHash: contract.storage.storageHash,
          profileHash: contract.profileHash,
          ...(contract.execution === undefined
            ? {}
            : { executionHash: contract.execution.executionHash }),
        };
      });
      assertContractHashes({ contracts, normalizeStorage: project.normalizeStorage });
      expect(contracts.slice(1).map(({ storageHash }) => storageHash)).toEqual(snapshots);
    });

    it('has snapshots, migrations and refs this release reads and verifies', async () => {
      const snapshotHashes = await Promise.all(
        snapshots.map(async (hash) => {
          const snapshot = await readContractSnapshotJson(
            migrationsDir,
            hash,
            verifySnapshotContent,
          );
          return Reflect.get(Object(Reflect.get(Object(snapshot), 'storage')), 'storageHash');
        }),
      );
      const packages = await Promise.all(
        readdirSync(join(migrationsDir, 'app'))
          .filter((name) => name !== 'refs')
          .map((name) => readMigrationPackage(join(migrationsDir, 'app', name), { migrationsDir })),
      );
      const refs = await readRefs(join(migrationsDir, 'app/refs'));
      expect({
        snapshotHashes,
        migrationsVerified: packages.map((pkg) => verifyMigrationHash(pkg).ok),
        migrationEndsAreSnapshots: packages.every(({ metadata: { from, to } }) =>
          [from, to].every((hash) => hash === null || snapshots.includes(hash)),
        ),
        refs: Object.keys(refs).sort(),
        refsNameSnapshots: Object.values(refs).every((ref) => snapshots.includes(ref.hash)),
      }).toEqual({
        snapshotHashes: snapshots,
        migrationsVerified: [true, true],
        migrationEndsAreSnapshots: true,
        refs: ['db', 'production'],
        refsNameSnapshots: true,
      });
    });

    it('loads as a contract space with no integrity violation', async () => {
      const aggregate = await loadContractSpaceAggregate({
        migrationsDir,
        deserializeContract: project.deserializeContract,
        appContract: readContract(project.contract),
        verifySnapshotContent,
      });
      expect({
        packages: aggregate.app.packages.length,
        violations: aggregate.checkIntegrity({ checkContracts: true }),
      }).toEqual({ packages: 2, violations: [] });
    });
  },
);
