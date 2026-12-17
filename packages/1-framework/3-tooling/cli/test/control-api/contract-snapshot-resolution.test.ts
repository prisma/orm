import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import type { PrismaConfig } from '@internal/config/config-types';
import type { MigrationPlanOperation } from '@internal/framework-components/control';
import {
  contractSnapshotDir,
  writeContractSnapshot,
} from '@internal/migration-tools/contract-snapshot-store';
import { computeMigrationHash } from '@internal/migration-tools/hash';
import { writeMigrationPackage } from '@internal/migration-tools/io';
import type { MigrationMetadata } from '@internal/migration-tools/metadata';
import { formatMigrationDirName } from '@internal/migration-tools/migration-reading';
import { writeRef } from '@internal/migration-tools/refs';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type ResolveContractRefToSnapshotOptions,
  resolveContractRefToSnapshot,
} from '../../src/control-api/operations/contract-snapshot-resolution';
import { createTestProjectDir } from '../utils/test-project-dir';

const HASH_A = `${'a'.repeat(64)}`;
const HASH_FLOAT = `${'f'.repeat(64)}`;

function contractJsonForHash(storageHash: string): Record<string, unknown> {
  return {
    formatVersion: 1,
    targetFamily: 'sql',
    target: 'postgres',
    storage: { storageHash },
    models: {},
  };
}

describe('resolveContractRefToSnapshot', () => {
  let tempDir: string;
  let migrationsDir: string;
  let appMigrationsDir: string;
  let refsDir: string;
  let contractPathAbsolute: string;
  let config: PrismaConfig;

  async function seedBaselineMigration(): Promise<string> {
    const timestamp = new Date(2026, 0, 1, 10, 0);
    const baseMetadata: Omit<MigrationMetadata, 'migrationHash'> = {
      from: null,
      to: HASH_A,
      providedInvariants: [],
      createdAt: timestamp.toISOString(),
    };
    const ops: MigrationPlanOperation[] = [
      { id: 'table.users', label: 'Create table "users"', operationClass: 'additive' },
    ];
    const metadata: MigrationMetadata = {
      ...baseMetadata,
      migrationHash: computeMigrationHash(baseMetadata, ops),
    };
    const dirName = formatMigrationDirName(timestamp, 'add-users');
    await writeMigrationPackage(join(appMigrationsDir, dirName), metadata, ops);
    await writeContractSnapshot(migrationsDir, HASH_A, {
      contractJson: contractJsonForHash(HASH_A),
      contractDts: 'export type Contract = unknown;\n',
    });
    return dirName;
  }

  beforeEach(async () => {
    tempDir = createTestProjectDir('snapshot-resolution');
    migrationsDir = join(tempDir, 'migrations');
    appMigrationsDir = join(migrationsDir, 'app');
    refsDir = join(appMigrationsDir, 'refs');
    await mkdir(refsDir, { recursive: true });
    contractPathAbsolute = join(tempDir, 'contract.json');
    await writeFile(contractPathAbsolute, JSON.stringify(contractJsonForHash(HASH_FLOAT)));
    config = {
      family: {
        familyId: 'sql',
        create: vi.fn().mockReturnValue({
          deserializeContract: (json: unknown) => json,
        }),
      },
      target: {
        id: 'postgres',
        familyId: 'sql',
        targetId: 'postgres',
        kind: 'target',
        migrations: {},
      },
      contract: { output: contractPathAbsolute },
      migrations: { dir: 'migrations' },
    } as unknown as PrismaConfig;
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it('resolves a bundle hit to the snapshot store contract', async () => {
    await seedBaselineMigration();
    const result = await resolveContractRefToSnapshot({
      config,
      migrationsDir,
      migrationDirResolution: { cwd: tempDir, spaceMigrationsDir: appMigrationsDir },
      refInput: HASH_A,
      contractPathAbsolute,
      argument: 'the contract argument',
      fallbackToEmitted: true,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({
        hash: HASH_A,
        contractJson: contractJsonForHash(HASH_A),
        contractJsonPath: join(contractSnapshotDir(migrationsDir, HASH_A), 'contract.json'),
        source: 'snapshot',
      });
    }
  });

  it('falls back to the emitted contract when its storage hash matches', async () => {
    await seedBaselineMigration();
    await writeRef(refsDir, 'floating', { hash: HASH_FLOAT, invariants: [] });
    const result = await resolveContractRefToSnapshot({
      config,
      migrationsDir,
      migrationDirResolution: { cwd: tempDir, spaceMigrationsDir: appMigrationsDir },
      refInput: 'floating',
      contractPathAbsolute,
      argument: 'the contract argument',
      fallbackToEmitted: true,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({
        hash: HASH_FLOAT,
        contractJson: contractJsonForHash(HASH_FLOAT),
        contractJsonPath: contractPathAbsolute,
        source: 'emitted',
        ref: { name: 'floating', hash: HASH_FLOAT, invariants: [] },
      });
    }
  });

  it('falls back to an emitted contract a release candidate wrote, converted to format version 1', async () => {
    await seedBaselineMigration();
    await writeRef(refsDir, 'floating', { hash: HASH_FLOAT, invariants: [] });
    const { formatVersion: _, ...contract } = contractJsonForHash(HASH_FLOAT);
    const releaseCandidateFile = JSON.stringify({ schemaVersion: '1', ...contract });
    await writeFile(contractPathAbsolute, releaseCandidateFile);
    const result = await resolveContractRefToSnapshot({
      config,
      migrationsDir,
      migrationDirResolution: { cwd: tempDir, spaceMigrationsDir: appMigrationsDir },
      refInput: 'floating',
      contractPathAbsolute,
      argument: 'the contract argument',
      fallbackToEmitted: true,
    });
    expect(result).toMatchObject({
      ok: true,
      value: { source: 'emitted', contractJson: contractJsonForHash(HASH_FLOAT) },
    });
    expect(result.ok && result.value.contractJson).not.toHaveProperty('schemaVersion');
    expect(await readFile(contractPathAbsolute, 'utf-8')).toBe(releaseCandidateFile);
  });

  it('refuses a non-matching fallback with the exact "No contract file found" envelope', async () => {
    const HASH_OTHER = `${'d'.repeat(64)}`;
    await seedBaselineMigration();
    await writeRef(refsDir, 'floating', { hash: HASH_OTHER, invariants: [] });
    const result = await resolveContractRefToSnapshot({
      config,
      migrationsDir,
      migrationDirResolution: { cwd: tempDir, spaceMigrationsDir: appMigrationsDir },
      refInput: 'floating',
      contractPathAbsolute,
      argument: 'the contract argument',
      fallbackToEmitted: true,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const envelope = result.failure.toEnvelope();
      expect(envelope.summary).toBe(`No contract file found for hash "${HASH_OTHER}"`);
      expect(envelope.why).toBe(
        `Resolved contract reference "floating" to hash "${HASH_OTHER}" but no migration produces that hash and the emitted contract does not match.`,
      );
      expect(envelope.fix).toBe(
        'Ensure the target contract exists on disk — either as a migration endpoint or as the emitted contract.json.',
      );
      expect(envelope.meta).toEqual({ input: 'floating', storageHash: HASH_OTHER });
    }
  });

  it('refuses a missing bundle without fallback with the exact "No migration bundle found" envelope', async () => {
    await seedBaselineMigration();
    await writeRef(refsDir, 'floating', { hash: HASH_FLOAT, invariants: [] });
    const result = await resolveContractRefToSnapshot({
      config,
      migrationsDir,
      migrationDirResolution: { cwd: tempDir, spaceMigrationsDir: appMigrationsDir },
      refInput: 'floating',
      argument: '--to',
      fallbackToEmitted: false,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      // errorUnexpected keeps the fixed 'Unexpected error' summary; the
      // command-specific text lives in `why`/`fix` (same envelope db update
      // produced before the extraction).
      const envelope = result.failure.toEnvelope();
      expect(envelope.code).toBe('CLI.UNEXPECTED');
      expect(envelope.why).toBe(
        `The ref resolved successfully but no on-disk migration package has a destination (\`to\`) hash matching ${HASH_FLOAT}.`,
      );
      expect(envelope.fix).toBe(
        'Provide a ref or hash that corresponds to an existing migration package, or run `migration list` to see available migrations.',
      );
    }
  });

  it('refuses a missing emitted contract with CLI.FILE_NOT_FOUND naming the path', async () => {
    await seedBaselineMigration();
    await writeRef(refsDir, 'floating', { hash: HASH_FLOAT, invariants: [] });
    await rm(contractPathAbsolute, { force: true });
    const result = await resolveContractRefToSnapshot({
      config,
      migrationsDir,
      migrationDirResolution: { cwd: tempDir, spaceMigrationsDir: appMigrationsDir },
      refInput: 'floating',
      contractPathAbsolute,
      argument: 'the contract argument',
      fallbackToEmitted: true,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const envelope = result.failure.toEnvelope();
      expect(envelope.code).toBe('CLI.FILE_NOT_FOUND');
      expect(envelope.why).toBe(`Contract file not found at ${contractPathAbsolute}`);
      expect(envelope.where).toEqual({ path: contractPathAbsolute });
    }
  });

  it('refuses an unparseable emitted contract with the deserialization envelope naming the path', async () => {
    await seedBaselineMigration();
    await writeRef(refsDir, 'floating', { hash: HASH_FLOAT, invariants: [] });
    await writeFile(contractPathAbsolute, '{not json');
    const result = await resolveContractRefToSnapshot({
      config,
      migrationsDir,
      migrationDirResolution: { cwd: tempDir, spaceMigrationsDir: appMigrationsDir },
      refInput: 'floating',
      contractPathAbsolute,
      argument: 'the contract argument',
      fallbackToEmitted: true,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const envelope = result.failure.toEnvelope();
      expect(envelope.code).toBe('MIGRATION.CONTRACT_DESERIALIZATION_FAILED');
      expect(envelope.meta).toMatchObject({ filePath: contractPathAbsolute });
      expect(envelope.why).toContain(contractPathAbsolute);
    }
  });

  it('refuses a JSON `null` emitted contract as a shape failure, not a crash', async () => {
    await seedBaselineMigration();
    await writeRef(refsDir, 'floating', { hash: HASH_FLOAT, invariants: [] });
    await writeFile(contractPathAbsolute, 'null');
    const result = await resolveContractRefToSnapshot({
      config,
      migrationsDir,
      migrationDirResolution: { cwd: tempDir, spaceMigrationsDir: appMigrationsDir },
      refInput: 'floating',
      contractPathAbsolute,
      argument: 'the contract argument',
      fallbackToEmitted: true,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const envelope = result.failure.toEnvelope();
      expect(envelope.code).toBe('MIGRATION.CONTRACT_DESERIALIZATION_FAILED');
      expect(envelope.meta).toMatchObject({ filePath: contractPathAbsolute });
      expect(envelope.meta?.['message']).toContain('null');
    }
  });

  it('requires the emitted contract path when fallbackToEmitted is true (type-level)', () => {
    const build = (o: ResolveContractRefToSnapshotOptions) => o;
    // @ts-expect-error contractPathAbsolute is required when fallbackToEmitted is true
    build({
      config,
      migrationsDir,
      migrationDirResolution: { cwd: tempDir, spaceMigrationsDir: appMigrationsDir },
      refInput: 'x',
      argument: 'the contract argument',
      fallbackToEmitted: true,
    });
    expect(true).toBe(true);
  });

  it('resolves a path to a migration directory, relative to cwd, to its destination contract', async () => {
    const dirName = await seedBaselineMigration();
    const result = await resolveContractRefToSnapshot({
      config,
      migrationsDir,
      migrationDirResolution: { cwd: join(tempDir, 'src'), spaceMigrationsDir: appMigrationsDir },
      refInput: `../migrations/app/${dirName}`,
      argument: '--to',
      fallbackToEmitted: false,
    });
    expect(result).toMatchObject({ ok: true, value: { hash: HASH_A, source: 'snapshot' } });
  });

  it('maps an unresolvable reference through the ref-resolution envelope', async () => {
    await seedBaselineMigration();
    const result = await resolveContractRefToSnapshot({
      config,
      migrationsDir,
      migrationDirResolution: { cwd: tempDir, spaceMigrationsDir: appMigrationsDir },
      refInput: 'no-such-ref',
      contractPathAbsolute,
      argument: 'the contract argument',
      fallbackToEmitted: true,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const envelope = result.failure.toEnvelope();
      expect(envelope.summary).toBe('Not a known contract reference: "no-such-ref"');
      expect(envelope.meta).toMatchObject({ input: 'no-such-ref', grammar: 'contract' });
    }
  });
});
