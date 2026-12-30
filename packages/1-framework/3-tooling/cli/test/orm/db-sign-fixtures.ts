import { existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import type {
  SchemaDiffIssue,
  VerifyDatabaseSchemaResult,
} from '@internal/framework-components/control';
import { readRef } from '@internal/migration-tools/refs';
import { blindCast } from '@internal/utils/casts';
import { ok } from '@internal/utils/result';
import type { Block, Envelope, MountedTree, PresentedResult } from '@prisma/cli-engine';
import type { Diagnostic } from '@prisma/cli-engine/protocol';
import { join } from 'pathe';
import { type Mock, vi } from 'vitest';
import type { DbSignSpaceOutcome } from '../../src/control-api/operations/db-sign';
import type { ControlClient } from '../../src/control-api/types';
import { BIN_COMMANDS, BIN_GROUPS } from '../../src/orm/cli';
import { createDbSignCommand } from '../../src/orm/db/sign';
import { createOrmTestCli } from '../helpers/orm-test-cli';
import { createTestProjectDir, writeProjectManifest } from '../utils/test-project-dir';

export const HASH_A = `4cb4256${'0'.repeat(57)}`;
export const HASH_PREVIOUS = `9d0f118${'2'.repeat(57)}`;
export const HASH_EXT = `e7a0c3d${'3'.repeat(57)}`;
export const PROFILE_HASH = `7b11e2c${'4'.repeat(57)}`;
export const HASH_MOVED = `5a6b7c8${'5'.repeat(57)}`;
export const CONNECTION = 'postgres://user:secret@localhost:5432/appdb';
export const MASKED_CONNECTION = 'postgres://****:****@localhost:5432/appdb';
export const EMITTED_CONTRACT_DTS = 'export type Contract = unknown;\n';
/** What the fake client renders for any contract: the snapshot must carry this, not the file on disk. */
export const RENDERED_CONTRACT_DTS = '// rendered\nexport type Contract = { rendered: true };\n';
export const SNAPSHOT_CONTRACT_DTS = '/* rendered */ export type Contract = { rendered: true };\n';

export const mocks: Record<'connect' | 'close' | 'dbSign' | 'renderContractDts', Mock> = {
  connect: vi.fn(),
  close: vi.fn(),
  dbSign: vi.fn(),
  renderContractDts: vi.fn(),
};

/**
 * The command is mounted over a fake control client instead of the module
 * being mocked: `createDbSignCommand` takes the client factory as its seam.
 */
const commands: MountedTree = {
  ...BIN_COMMANDS,
  'db sign': createDbSignCommand(() =>
    blindCast<ControlClient, 'the fake implements only what db sign touches'>({
      connect: mocks.connect,
      dbSign: mocks.dbSign,
      renderContractDts: mocks.renderContractDts,
      close: mocks.close,
    }),
  ),
};
const groups = BIN_GROUPS;

const dirs: string[] = [];

export async function projectDir(options: { readonly contract?: boolean } = {}): Promise<string> {
  const dir = createTestProjectDir('orm-db-sign');
  dirs.push(dir);
  writeProjectManifest(dir);
  if (options.contract !== false) {
    await mkdir(join(dir, 'output'), { recursive: true });
    await writeFile(
      join(dir, 'output', 'contract.json'),
      JSON.stringify({ formatVersion: 1, storage: { storageHash: HASH_A }, target: 'postgres' }),
      'utf-8',
    );
    await writeFile(join(dir, 'output', 'contract.d.ts'), EMITTED_CONTRACT_DTS, 'utf-8');
  }
  return dir;
}

export async function cleanupProjectDirs(): Promise<void> {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
}

export function refsDirOf(dir: string, space = 'app'): string {
  return join(dir, 'migrations', space, 'refs');
}

export async function refHashOf(
  dir: string,
  name: string,
  space = 'app',
): Promise<string | undefined> {
  return existsSync(join(refsDirOf(dir, space), `${name}.json`))
    ? (await readRef(refsDirOf(dir, space), name)).hash
    : undefined;
}

const DESCRIPTOR = { familyId: 'sql', targetId: 'postgres', version: '1.0.0', create: () => ({}) };

/**
 * The fake family stamps every contract it hydrates, so a test can tell a
 * value that crossed the `deserializeContract` seam from a bare `JSON.parse`.
 */
export function ormConfig(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    family: {
      kind: 'family',
      id: 'sql',
      familyId: 'sql',
      version: '1.0.0',
      emission: {},
      create: () => ({
        deserializeContract: (json: unknown) => ({ ...Object(json), hydrated: true }),
      }),
    },
    target: { ...DESCRIPTOR, kind: 'target', id: 'postgres', migrations: {} },
    adapter: { ...DESCRIPTOR, kind: 'adapter', id: 'pg' },
    driver: { ...DESCRIPTOR, kind: 'driver', id: 'pg-driver' },
    db: { connection: CONNECTION },
    contract: {
      source: { format: 'typescript', inputs: [], load: async () => ({}) },
      output: 'output/contract.json',
      typesModule: '@acme/orm-db/contract-types',
    },
    ...overrides,
  };
}

export function harness(config: Record<string, unknown>) {
  return createOrmTestCli({ commands, groups, orm: config });
}

export const MISSING_COLUMN = blindCast<
  SchemaDiffIssue,
  'The renderer reads the path and which side is present'
>({ path: ['public', 'users', 'email'], expected: { id: 'email', nodeKind: 'column' } });

export const DRIFTED: VerifyDatabaseSchemaResult = {
  ok: false,
  code: 'CONTRACT.SCHEMA_VERIFICATION_FAILED',
  summary: 'Database schema does not satisfy contract',
  contract: { storageHash: HASH_A },
  target: { expected: 'postgres' },
  schema: { issues: [MISSING_COLUMN] },
  meta: { strict: false },
  timings: { total: 1 },
};

export const OLDER_THAN_SUPPORTED =
  'This release of Prisma requires PostgreSQL 15 or later. This database runs PostgreSQL 14.10. Upgrade the database to PostgreSQL 15 or later.';

export const DATABASE_NOT_PROVIDED: SchemaDiffIssue = blindCast<
  SchemaDiffIssue,
  'The renderer reads the path, which side is present and the explanation'
>({
  path: ['requiredCapabilities'],
  expected: { id: 'requiredCapabilities', nodeKind: 'database-capabilities' },
  explanation: {
    text: OLDER_THAN_SUPPORTED,
    cause: 'database-capabilities-not-provided',
    notProvided: {
      database: 'PostgreSQL',
      findings: [{ kind: 'older-than-supported', databaseVersion: '14.10', oldestSupported: 15 }],
    },
  },
});

export const NOT_PROVIDED: VerifyDatabaseSchemaResult = {
  ok: false,
  code: 'CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED',
  summary: OLDER_THAN_SUPPORTED,
  contract: { storageHash: HASH_A },
  target: { expected: 'postgres' },
  schema: { issues: [DATABASE_NOT_PROVIDED] },
  meta: { strict: false },
  timings: { total: 1 },
};

export function schemaResult(
  overrides: Partial<VerifyDatabaseSchemaResult> = {},
): VerifyDatabaseSchemaResult {
  return {
    ok: true,
    summary: 'Database schema satisfies contract',
    contract: { storageHash: HASH_A },
    target: { expected: 'postgres' },
    schema: { issues: [] },
    meta: { strict: false },
    timings: { total: 1 },
    ...overrides,
  };
}

export function signedSpace(space: string, storageHash: string): DbSignSpaceOutcome {
  return {
    space,
    status: 'updated',
    contract: { storageHash, profileHash: PROFILE_HASH },
    previous: { storageHash: HASH_PREVIOUS, profileHash: PROFILE_HASH },
  };
}

export function conflictSpace(space: string, storageHash: string): DbSignSpaceOutcome {
  return {
    space,
    status: 'conflict',
    reason: 'storageHash',
    contract: { storageHash, profileHash: PROFILE_HASH },
    expected: { storageHash: HASH_PREVIOUS, profileHash: PROFILE_HASH },
    found: { storageHash: HASH_MOVED, profileHash: PROFILE_HASH },
  };
}

export function failedSpace(
  space: string,
  storageHash: string,
  schema: VerifyDatabaseSchemaResult = DRIFTED,
): DbSignSpaceOutcome {
  return {
    space,
    status: 'failed',
    contract: { storageHash, profileHash: PROFILE_HASH },
    schema,
  };
}

/** The family signs the contract it is handed, so the fake reports that contract's hash. */
interface DbSignInput {
  readonly contract: { readonly storage: { readonly storageHash: string } };
}

export function resetMocks(): void {
  mocks.connect.mockReset().mockResolvedValue(undefined);
  mocks.close.mockReset().mockResolvedValue(undefined);
  mocks.renderContractDts.mockReset().mockResolvedValue(ok({ contractDts: RENDERED_CONTRACT_DTS }));
  mocks.dbSign.mockReset().mockImplementation(async (input: DbSignInput) =>
    ok({
      changePolicy: ['migrate', 'reconcile'],
      spaces: [signedSpace('app', input.contract.storage.storageHash)],
    }),
  );
}

/** The findings of a run: on a run that left a space unsigned, those the error carries. */
export function diagnosticsOf(run: {
  readonly presented: PresentedResult<unknown> | undefined;
  readonly envelope?: Envelope | undefined;
}): readonly Diagnostic[] {
  return run.presented?.diagnostics ?? run.envelope?.diagnostics ?? [];
}

/** The one-line outcome of a run: the error's summary when a space was left unsigned, else the line after the spaces. */
export function signSummaryOf(run: {
  readonly presented?: { readonly presentation: { readonly human: readonly Block[] } } | undefined;
  readonly envelope?: Envelope | undefined;
}): string | undefined {
  if (run.envelope?.ok === false) return run.envelope.error.summary;
  const block = run.presented?.presentation.human[2];
  return block?.kind === 'summary' && typeof block.text === 'string' ? block.text : undefined;
}

/** The error of a run that left a space unsigned, with how every space ended in its `meta`. */
export function notSignedErrorOf(run: { readonly envelope: Envelope | undefined }) {
  const envelope = run.envelope;
  if (envelope === undefined || envelope.ok) {
    throw new Error('db sign did not fail');
  }
  return {
    exitCode: envelope.exitCode,
    code: envelope.error.code,
    meta: envelope.error.meta,
  };
}

/** How `MIGRATION.SIGN_SPACES_NOT_SIGNED` lists a space {@link conflictSpace} built. */
export function conflictSpaceResult(spaceId: string, storageHash: string) {
  return {
    spaceId,
    outcome: 'conflict',
    contract: { storageHash, profileHash: PROFILE_HASH },
    reason: 'storageHash',
    expected: { storageHash: HASH_PREVIOUS, profileHash: PROFILE_HASH },
    found: { storageHash: HASH_MOVED, profileHash: PROFILE_HASH },
  };
}

/** How the `--json` result reports a space {@link signedSpace} built. */
export function signedSpaceResult(spaceId: string, storageHash: string) {
  return {
    spaceId,
    outcome: 'updated',
    contract: { storageHash, profileHash: PROFILE_HASH },
    previous: { storageHash: HASH_PREVIOUS, profileHash: PROFILE_HASH },
  };
}
