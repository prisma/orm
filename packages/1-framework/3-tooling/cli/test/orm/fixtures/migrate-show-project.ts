import { mkdir, rm, writeFile } from 'node:fs/promises';
import type { MigrationPlanOperation } from '@internal/framework-components/control';
import { writeContractSnapshot } from '@internal/migration-tools/contract-snapshot-store';
import { computeMigrationHash } from '@internal/migration-tools/hash';
import { writeMigrationPackage } from '@internal/migration-tools/io';
import type { MigrationMetadata } from '@internal/migration-tools/metadata';
import { writeRef } from '@internal/migration-tools/refs';
import { ok } from '@internal/utils/result';
import type { Block } from '@prisma/cli-engine';
import { join } from 'pathe';
import { type Mock, vi } from 'vitest';
import type { ControlClient } from '../../../src/control-api/types';
import { BIN_GROUPS, createBinCommands } from '../../../src/orm/cli';
import { databaseConfig } from '../../helpers/database-config';
import { createOrmTestCli } from '../../helpers/orm-test-cli';
import { createTestProjectDir } from '../../utils/test-project-dir';

/** The control-client double every `db migrate --dry-run` test runs against. */
export const mocks: Readonly<
  Record<
    'connect' | 'readAllSignatures' | 'readDatabaseConfig' | 'readLedger' | 'migrate' | 'close',
    Mock
  >
> = {
  connect: vi.fn(),
  readAllSignatures: vi.fn(),
  readDatabaseConfig: vi.fn(),
  readLedger: vi.fn(),
  migrate: vi.fn(),
  close: vi.fn(),
};

const commands = createBinCommands(
  () =>
    ({
      connect: mocks.connect,
      bringPrismaContractSpaceUpToDate: async () => undefined,
      readAllSignatures: mocks.readAllSignatures,
      readDatabaseConfig: mocks.readDatabaseConfig,
      readLedger: mocks.readLedger,
      migrate: mocks.migrate,
      renderContractDts: async () => ok({ contractDts: '' }),
      close: mocks.close,
    }) as unknown as ControlClient,
);

export const EMPTY = 'empty';
export const C1 = '1'.repeat(64);
export const C2 = '2'.repeat(64);
export const EXT_C1 = 'e'.repeat(64);
export const UNKNOWN = 'd'.repeat(64);
const TARGET = 'mock';
const FAMILY = 'mock';

const OPS: readonly MigrationPlanOperation[] = [
  { id: 'table.users', label: 'Create table users', operationClass: 'additive' },
];

export function contractEnvelope(storageHash: string): Record<string, unknown> {
  return {
    storage: { storageHash, namespaces: {} },
    formatVersion: 1,
    target: TARGET,
    targetFamily: FAMILY,
  };
}

const tempDirs: string[] = [];

export async function removeMigrateShowProjects(): Promise<void> {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
}

export function resetMigrateShowMocks(): void {
  mocks.connect.mockReset().mockResolvedValue(undefined);
  mocks.close.mockReset().mockResolvedValue(undefined);
  mocks.readAllSignatures.mockReset().mockResolvedValue(new Map());
  mocks.readDatabaseConfig.mockReset().mockImplementation(async () => databaseConfig());
  mocks.readLedger.mockReset().mockResolvedValue([]);
  mocks.migrate.mockReset();
}

export async function writePkg(
  dir: string,
  base: Omit<MigrationMetadata, 'migrationHash'>,
  ops: readonly MigrationPlanOperation[] = OPS,
): Promise<string> {
  const dirName = `20260101_100000_${base.to.slice(7, 13)}`;
  const metadata: MigrationMetadata = {
    ...base,
    migrationHash: computeMigrationHash(base, [...ops]),
  };
  await writeMigrationPackage(join(dir, dirName), metadata, [...ops]);
  return dirName;
}

/** A linear app history: empty → C1 → C2, with the emitted contract at C2. */
export async function buildProject(): Promise<string> {
  const cwd = createTestProjectDir('orm-migrate-show');
  tempDirs.push(cwd);
  const appDir = join(cwd, 'migrations', 'app');
  await mkdir(appDir, { recursive: true });
  await writePkg(appDir, {
    from: EMPTY,
    to: C1,
    providedInvariants: [],
    createdAt: '2026-01-01T10:00:00.000Z',
  });
  await writePkg(appDir, {
    from: C1,
    to: C2,
    providedInvariants: [],
    createdAt: '2026-01-01T10:01:00.000Z',
  });
  for (const hash of [C1, C2]) {
    await writeContractSnapshot(join(cwd, 'migrations'), hash, {
      contractJson: contractEnvelope(hash),
      contractDts: 'export type Contract = unknown;\n',
    });
  }
  await writeFile(join(cwd, 'contract.json'), JSON.stringify(contractEnvelope(C2)));
  return cwd;
}

/** A project whose app space has no migrations, with the emitted contract at C2. */
export async function buildProjectWithoutMigrations(): Promise<string> {
  const cwd = createTestProjectDir('orm-migrate-show');
  tempDirs.push(cwd);
  await mkdir(join(cwd, 'migrations', 'app'), { recursive: true });
  await writeFile(join(cwd, 'contract.json'), JSON.stringify(contractEnvelope(C2)));
  return cwd;
}

/** Adds a declared pgvector space with its own empty → EXT_C1 graph. */
export async function addExtensionSpace(cwd: string): Promise<string> {
  const extDir = join(cwd, 'migrations', 'pgvector');
  const dirName = await writePkg(extDir, {
    from: EMPTY,
    to: EXT_C1,
    providedInvariants: [],
    createdAt: '2026-01-01T09:00:00.000Z',
  });
  await writeRef(join(extDir, 'refs'), 'head', { hash: EXT_C1, invariants: [] });
  await writeContractSnapshot(join(cwd, 'migrations'), EXT_C1, {
    contractJson: contractEnvelope(EXT_C1),
    contractDts: 'export type Contract = unknown;\n',
  });
  return dirName;
}

export function pgvectorExtension(): Record<string, unknown> {
  return {
    kind: 'extension',
    id: 'pgvector',
    familyId: FAMILY,
    targetId: TARGET,
    version: '1.0.0',
    create: () => ({}),
    contractSpace: {
      contractJson: contractEnvelope(EXT_C1),
      headRef: { hash: EXT_C1, invariants: [] },
      migrations: [],
    },
  };
}

export function ormConfig(
  cwd: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    family: {
      kind: 'family',
      id: FAMILY,
      familyId: FAMILY,
      version: '1.0.0',
      emission: {},
      create: () => ({
        deserializeContract: (json: unknown) => json,
        storageNameOf: (operation: MigrationPlanOperation) => operation.id,
        accessChangesOf: () => [],
      }),
    },
    target: {
      kind: 'target',
      id: TARGET,
      familyId: FAMILY,
      targetId: TARGET,
      version: '1.0.0',
      create: () => ({}),
      migrations: {},
    },
    adapter: {
      kind: 'adapter',
      id: 'mock',
      familyId: FAMILY,
      targetId: TARGET,
      version: '1.0.0',
      create: () => ({}),
    },
    driver: {
      kind: 'driver',
      id: 'mock',
      familyId: FAMILY,
      targetId: TARGET,
      version: '1.0.0',
      create: () => ({}),
    },
    db: { connection: 'postgres://user:secret@localhost:5432/appdb' },
    contract: {
      source: { format: 'typescript', inputs: [], load: async () => ({}) },
      output: join(cwd, 'contract.json'),
      typesModule: '@acme/orm-db/contract-types',
    },
    migrations: { dir: 'migrations' },
    ...overrides,
  };
}

export function harness(config: Record<string, unknown>) {
  return createOrmTestCli({ commands, groups: BIN_GROUPS, orm: config });
}

/**
 * A harness whose control client records the name of every method the command calls, and answers
 * the reads as {@link mocks} does.
 */
export function recordingHarness(called: Set<string>) {
  const reads: Record<string, Mock> = {
    connect: mocks.connect,
    readAllSignatures: mocks.readAllSignatures,
    readDatabaseConfig: mocks.readDatabaseConfig,
    readLedger: mocks.readLedger,
    renderContractDts: vi.fn(async () => ok({ contractDts: '' })),
    close: mocks.close,
  };
  const client = new Proxy(
    {},
    {
      get: (_target, name) =>
        typeof name !== 'string' || name === 'then'
          ? undefined
          : (...args: unknown[]) => {
              called.add(name);
              return reads[name]?.(...args);
            },
    },
  );
  const recordingCommands = createBinCommands(() => client as ControlClient);
  return (config: Record<string, unknown>) =>
    createOrmTestCli({ commands: recordingCommands, groups: BIN_GROUPS, orm: config });
}

/** Flattens a drawing block's span lines into plain strings. */
export function drawingLines(blocks: readonly Block[]): readonly string[] {
  return blocks
    .filter((block) => block.kind === 'drawing')
    .flatMap((block) =>
      block.lines.map((line) =>
        typeof line === 'string'
          ? line
          : line.map((span) => (typeof span === 'string' ? span : span.text)).join(''),
      ),
    );
}
