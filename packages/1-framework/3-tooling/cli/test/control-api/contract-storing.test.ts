import { mkdir, rm, writeFile } from 'node:fs/promises';
import type { ControlFamilyInstance } from '@internal/framework-components/control';
import type { AggregateMigrationEdgeRef } from '@internal/migration-tools/aggregate';
import type { PerSpacePlan } from '@internal/migration-tools/aggregate-planning';
import { contractSnapshotDir } from '@internal/migration-tools/contract-snapshot-store';
import { blindCast } from '@internal/utils/casts';
import { dirname, join } from 'pathe';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type ContractStoring,
  checkContractsToStore,
  contractStoringOf,
} from '../../src/control-api/operations/contract-storing';
import type { UnrecordedSnapshot } from '../../src/control-api/types';
import { chooseAction, editFileAction, runCommandAction } from '../../src/utils/next-actions';
import { createTestProjectDir } from '../utils/test-project-dir';

const NOT_JSON = 'a1'.repeat(32);
const ABSENT = 'b2'.repeat(32);

const withoutStore = blindCast<
  ControlFamilyInstance<string, unknown>,
  'contractStoringOf reads only whether readContract is present'
>({ familyId: 'sql' });
const withStore = blindCast<
  ControlFamilyInstance<string, unknown>,
  'contractStoringOf reads only whether readContract is present'
>({ familyId: 'sql', readContract: async () => undefined });

const projectDirs: string[] = [];
afterEach(async () => {
  await Promise.all(projectDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function migrationsDirWithSnapshotNotJson(): Promise<string> {
  const projectDir = createTestProjectDir('contract-storing');
  projectDirs.push(projectDir);
  const migrationsDir = join(projectDir, 'migrations');
  await mkdir(contractSnapshotDir(migrationsDir, NOT_JSON), { recursive: true });
  await writeFile(join(contractSnapshotDir(migrationsDir, NOT_JSON), 'contract.json'), '{ nope');
  return migrationsDir;
}

function edge(dirName: string, to: string, destinationContractJson?: unknown) {
  const ref: AggregateMigrationEdgeRef = {
    migrationHash: `sha256:${dirName}`,
    dirName,
    from: 'a'.repeat(64),
    to,
    operationCount: 1,
    ...(destinationContractJson === undefined ? {} : { destinationContractJson }),
  };
  return ref;
}

function planWith(...migrationEdges: AggregateMigrationEdgeRef[]): PerSpacePlan {
  return blindCast<PerSpacePlan, 'checkContractsToStore reads only migrationEdges'>({
    migrationEdges,
  });
}

describe('contractStoringOf', () => {
  it('settles each setting against whether the family keeps a contract store', () => {
    const settle = (ledgerContracts: boolean | undefined, instance = withStore) => {
      const settled = contractStoringOf(ledgerContracts, instance, 'postgres');
      return settled.ok ? settled.value : settled.failure.code;
    };

    expect({
      unsetWithStore: settle(undefined),
      unsetWithoutStore: settle(undefined, withoutStore),
      falseWithStore: settle(false),
      falseWithoutStore: settle(false, withoutStore),
      trueWithStore: settle(true),
    }).toEqual({
      unsetWithStore: 'where-readable',
      unsetWithoutStore: 'none',
      falseWithStore: 'none',
      falseWithoutStore: 'none',
      trueWithStore: 'every',
    });
  });

  it('refuses true where the family keeps no contract store, naming the target', () => {
    const settled = contractStoringOf(true, withoutStore, 'sqlite');

    expect(settled.ok ? undefined : settled.failure).toMatchObject({
      code: 'MIGRATION.CONTRACT_STORE_UNSUPPORTED',
      why: expect.stringContaining('the target "sqlite" cannot store them'),
      nextActions: [
        editFileAction('Remove `db.ledgerContracts` from prisma.config.ts, or set it to `false`.'),
      ],
      meta: { targetId: 'sqlite' },
    });
  });
});

describe('checkContractsToStore', () => {
  async function check(storing: ContractStoring, edges: readonly AggregateMigrationEdgeRef[]) {
    const migrationsDir = await migrationsDirWithSnapshotNotJson();
    const reported: UnrecordedSnapshot[] = [];
    const result = await checkContractsToStore({
      storing,
      resolutions: [{ spaceId: 'app', entry: planWith(...edges) }],
      migrationsDir,
      verifySnapshotContent: undefined,
      onUnrecordedSnapshot: (unrecorded) => reported.push(unrecorded),
      invocation: { cwd: process.cwd(), configPath: undefined, dbGiven: false },
    });
    return { migrationsDir, reported, result };
  }

  it('warns of an unreadable snapshot where contracts are stored where readable', async () => {
    const { migrationsDir, reported, result } = await check('where-readable', [
      edge('20260101T0000_init', NOT_JSON),
    ]);

    expect({ ok: result.ok, reported }).toEqual({
      ok: true,
      reported: [
        {
          spaceId: 'app',
          dirName: '20260101T0000_init',
          path: join(contractSnapshotDir(migrationsDir, NOT_JSON), 'contract.json'),
          reason: expect.stringContaining('Failed to parse'),
        },
      ],
    });
  });

  it('says nothing where no contract is stored', async () => {
    const { reported, result } = await check('none', [edge('20260101T0000_init', NOT_JSON)]);

    expect({ ok: result.ok, reported }).toEqual({ ok: true, reported: [] });
  });

  it('refuses an unreadable snapshot when every contract is stored, with the reason', async () => {
    const { migrationsDir, reported, result } = await check('every', [
      edge('20260101T0000_init', NOT_JSON),
    ]);

    expect(reported).toEqual([]);
    expect(result.ok ? undefined : result.failure).toMatchObject({
      code: 'MIGRATION.CONTRACT_STORE_SNAPSHOT_UNAVAILABLE',
      meta: {
        spaceId: 'app',
        dirName: '20260101T0000_init',
        path: join(contractSnapshotDir(migrationsDir, NOT_JSON), 'contract.json'),
        reason: expect.stringContaining('Failed to parse'),
      },
    });
  });

  it('refuses a missing snapshot when every contract is stored', async () => {
    const { result } = await check('every', [
      edge('20260101T0000_init', ABSENT, { storage: {} }),
      edge('20260102T0000_next', ABSENT),
    ]);

    expect(result.ok ? undefined : result.failure).toMatchObject({
      code: 'MIGRATION.CONTRACT_STORE_SNAPSHOT_UNAVAILABLE',
      why: expect.stringMatching(/its contract snapshot, .*contract\.json, is missing/),
      nextActions: [
        chooseAction('Restore the snapshot from version control and run the command again.'),
        editFileAction(
          'Or run the command once with `db.ledgerContracts` set to `false` in prisma.config.ts, then put the setting back. The migration is then applied without storing its contract, unless an earlier migration stored the same one; without it, Prisma Studio and the Console cannot show its schema, nor what the next migration changes.',
        ),
      ],
      meta: {
        spaceId: 'app',
        dirName: '20260102T0000_next',
        path: expect.stringMatching(new RegExp(`${ABSENT}/contract\\.json$`)),
      },
    });
  });

  it('passes when every migration carries its contract', async () => {
    const { result } = await check('every', [edge('db-update', ABSENT, { storage: {} })]);

    expect(result.ok).toBe(true);
  });
});

describe('the refusal of a contract that cannot be stored', () => {
  it("tells the user an extension's package provides no snapshot for a migration whose snapshot is missing", async () => {
    const result = await checkContractsToStore({
      storing: 'every',
      resolutions: [{ spaceId: 'pgvector', entry: planWith(edge('20261029T0000_index', ABSENT)) }],
      migrationsDir: join(createTestProjectDir('contract-storing'), 'migrations'),
      verifySnapshotContent: undefined,
      onUnrecordedSnapshot: undefined,
      invocation: { cwd: process.cwd(), configPath: undefined, dbGiven: false },
    });

    expect(result.ok ? undefined : result.failure).toMatchObject({
      code: 'MIGRATION.CONTRACT_STORE_SNAPSHOT_UNAVAILABLE',
      nextActions: [
        runCommandAction(
          'Run this command, which writes the snapshot of each migration the installed extension ships a contract for',
          '{bin} contract emit',
        ),
        editFileAction(
          'If the extension ships none for this migration, run the command once with `db.ledgerContracts` set to `false` in prisma.config.ts, then put the setting back. The migration is then applied without storing its contract, unless an earlier migration stored the same one; without it, Prisma Studio and the Console cannot show its schema, nor what the next migration changes.',
        ),
      ],
      meta: { spaceId: 'pgvector', dirName: '20261029T0000_index' },
    });
  });

  it("tells the user to restore an extension's malformed snapshot, or delete its folder and emit it again, as the command was run", async () => {
    const migrationsDir = await migrationsDirWithSnapshotNotJson();
    const result = await checkContractsToStore({
      storing: 'every',
      resolutions: [
        { spaceId: 'pgvector', entry: planWith(edge('20261029T0000_index', NOT_JSON)) },
      ],
      migrationsDir,
      verifySnapshotContent: undefined,
      onUnrecordedSnapshot: undefined,
      invocation: { cwd: dirname(migrationsDir), configPath: 'custom.config.ts', dbGiven: false },
    });

    expect(result.ok ? undefined : result.failure).toMatchObject({
      code: 'MIGRATION.CONTRACT_STORE_SNAPSHOT_UNAVAILABLE',
      nextActions: [
        chooseAction('Restore the snapshot from version control'),
        runCommandAction(
          "Or delete the snapshot's folder, migrations/snapshots/a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1, and run this command, which writes it again if the installed extension ships a contract for this migration",
          '{bin} contract emit --config custom.config.ts',
        ),
        chooseAction('Then run the command that gave this error again.'),
        editFileAction(
          'Or run the command once with `db.ledgerContracts` set to `false` in prisma.config.ts, then put the setting back. The migration is then applied without storing its contract, unless an earlier migration stored the same one; without it, Prisma Studio and the Console cannot show its schema, nor what the next migration changes.',
        ),
      ],
      meta: { spaceId: 'pgvector', dirName: '20261029T0000_index' },
    });
  });

  it('refuses a migration whose destination is not a storage hash with the same code, naming it', async () => {
    const result = await checkContractsToStore({
      storing: 'every',
      resolutions: [
        { spaceId: 'app', entry: planWith(edge('20260101T0000_legacy', 'legacy-hash')) },
      ],
      migrationsDir: join(createTestProjectDir('contract-storing'), 'migrations'),
      verifySnapshotContent: undefined,
      onUnrecordedSnapshot: undefined,
      invocation: { cwd: process.cwd(), configPath: undefined, dbGiven: false },
    });

    expect(result.ok ? undefined : result.failure).toMatchObject({
      code: 'MIGRATION.CONTRACT_STORE_SNAPSHOT_UNAVAILABLE',
      why: expect.stringContaining('the contract it ends at, "legacy-hash", is not a storage hash'),
    });
    expect(result.ok ? undefined : result.failure.meta).toEqual({
      spaceId: 'app',
      dirName: '20260101T0000_legacy',
    });
  });
});
