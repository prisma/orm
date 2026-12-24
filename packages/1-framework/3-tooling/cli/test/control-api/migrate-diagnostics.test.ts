import { rm, writeFile } from 'node:fs/promises';
import type { Contract, ContractSignatureRecord } from '@internal/contract/types';
import type {
  ContractStoreCapable,
  ControlDriverInstance,
  ControlFamilyInstance,
  MigrationPlanOperation,
  MigrationRunner,
  TargetMigrationsCapability,
} from '@internal/framework-components/control';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import {
  contractSnapshotDir,
  writeContractSnapshot,
} from '@internal/migration-tools/contract-snapshot-store';
import { computeMigrationHash } from '@internal/migration-tools/hash';
import { writeMigrationPackage } from '@internal/migration-tools/io';
import { type NamedRef, writeRef } from '@internal/migration-tools/refs';
import { blindCast } from '@internal/utils/casts';
import { ok } from '@internal/utils/result';
import { createSqlContract } from '@repo/test-utils';
import { join } from 'pathe';
import { afterEach, describe, expect, it } from 'vitest';
import { executeMigrate } from '../../src/control-api/operations/migrate';
import type { UnrecordedSnapshot } from '../../src/control-api/types';
import { databaseConfig } from '../helpers/database-config';
import { createTestProjectDir } from '../utils/test-project-dir';
import { stubContractSerializer } from './contract-serializer-stub';

const CONTRACT: Contract = createSqlContract();
const HEAD = CONTRACT.storage.storageHash;
const MIDDLE = 'ab'.repeat(32);
const FILL = '20260103T0000_fill_values';
const ERROR_REFERENCE = 'https://www.prisma.io/docs/orm/reference/error-reference';

const CREATE_TABLE: MigrationPlanOperation = {
  id: 'table.post',
  label: 'Create table post',
  operationClass: 'additive',
};
const FILL_VALUES: MigrationPlanOperation = {
  id: 'data.fill',
  label: 'Fill',
  operationClass: 'data',
  invariantId: 'values-filled',
};

const projectDirs: string[] = [];

afterEach(async () => {
  await Promise.all(projectDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function writeMigration(
  migrationsDir: string,
  dirName: string,
  ends: { readonly from: string; readonly to: string },
  op: MigrationPlanOperation = CREATE_TABLE,
): Promise<void> {
  const base = {
    ...ends,
    providedInvariants: op === FILL_VALUES ? ['values-filled'] : [],
    createdAt: '2026-01-01T00:00:00.000Z',
  };
  await writeMigrationPackage(
    join(migrationsDir, 'app', dirName),
    { ...base, migrationHash: computeMigrationHash(base, [op]) },
    [op],
  );
}

/** ∅ → MIDDLE → HEAD, and a migration at `fillAt` that changes only data. */
async function project(fillAt?: string): Promise<{ readonly cwd: string; readonly dir: string }> {
  const cwd = createTestProjectDir('migrate-diagnostics');
  projectDirs.push(cwd);
  const dir = join(cwd, 'migrations');
  await writeMigration(dir, '20260101T0000_initial', { from: EMPTY_CONTRACT_HASH, to: MIDDLE });
  await writeMigration(dir, '20260102T0000_second', { from: MIDDLE, to: HEAD });
  if (fillAt !== undefined) {
    await writeMigration(dir, FILL, { from: fillAt, to: fillAt }, FILL_VALUES);
  }
  for (const storageHash of [MIDDLE, HEAD]) {
    await writeContractSnapshot(dir, storageHash, {
      contractJson: {
        formatVersion: 1,
        ...CONTRACT,
        storage: { ...CONTRACT.storage, storageHash },
      },
      contractDts: 'export type Contract = never;\n',
    });
  }
  return { cwd, dir };
}

function familyOver(
  signatures: ReadonlyMap<string, ContractSignatureRecord>,
): ControlFamilyInstance<'sql', unknown> {
  const used: Pick<
    ControlFamilyInstance<'sql', unknown>,
    | 'familyId'
    | 'deserializeContract'
    | 'readAllSignatures'
    | 'accessChangesOf'
    | 'readDatabaseConfig'
    | 'databaseConfigLocation'
  > &
    ContractStoreCapable<'sql'> = {
    familyId: 'sql',
    databaseConfigLocation: 'the table prisma.config',
    readContract: async () => undefined,
    deserializeContract: (json) =>
      blindCast<Contract, 'the snapshots in this test are written from Contract values'>(json),
    readAllSignatures: async () => signatures,
    readDatabaseConfig: async () => databaseConfig(),
    accessChangesOf: () => [],
  };
  return blindCast<
    ControlFamilyInstance<'sql', unknown>,
    'executeMigrate reads only the family members picked above'
  >(used);
}

const runner: MigrationRunner<'sql', 'postgres'> = {
  execute: async ({ perSpaceOptions }) =>
    ok({
      perSpaceResults: perSpaceOptions.map(({ space, plan }) => ({
        space,
        value: {
          operationsPlanned: plan.operations.length,
          operationsExecuted: plan.operations.length,
        },
      })),
    }),
};

interface Deploy {
  readonly databaseAt?: string;
  readonly recorded?: readonly string[];
  readonly ref?: Partial<NamedRef>;
  readonly permitPolicyChange?: boolean;
  readonly onUnrecordedSnapshot?: (unrecorded: UnrecordedSnapshot) => void;
}

async function deploy(
  { cwd, dir }: { readonly cwd: string; readonly dir: string },
  { databaseAt, recorded = [], ref, ...options }: Deploy,
) {
  const result = await executeMigrate({
    driver: blindCast<ControlDriverInstance<'sql', 'postgres'>, 'the fakes never touch it'>({
      familyId: 'sql',
      targetId: 'postgres',
      close: async () => {},
    }),
    invocation: { cwd, configPath: 'db/prisma.config.ts', dbGiven: true },
    familyInstance: familyOver(
      new Map(
        databaseAt === undefined
          ? []
          : [
              [
                'app',
                {
                  storageHash: databaseAt,
                  profileHash: '',
                  updatedAt: new Date(0),
                  invariants: recorded,
                },
              ],
            ],
      ),
    ),
    contract: CONTRACT,
    migrations: blindCast<
      TargetMigrationsCapability<'sql', 'postgres', ControlFamilyInstance<'sql', unknown>>,
      'executeMigrate only creates a runner'
    >({ createRunner: () => runner }),
    frameworkComponents: [],
    contractSerializer: stubContractSerializer,
    migrationsDir: dir,
    extensions: [],
    targetId: 'postgres',
    ...(ref === undefined
      ? {}
      : {
          target: { kind: 'ref', ref: { name: 'production', hash: HEAD, invariants: [], ...ref } },
        }),
    ...options,
  });
  if (!result.ok) throw result.failure;
  return result.value;
}

const RUN_IT_COMMANDS = [
  '{bin} migration ref invariant add production values-filled --config db/prisma.config.ts',
  '{bin} db migrate --to production --config db/prisma.config.ts --db <url>',
];

function commandsOf(value: Awaited<ReturnType<typeof deploy>>): readonly (string | undefined)[] {
  return (value.diagnostics ?? []).flatMap(({ nextActions }) =>
    nextActions.filter(({ kind }) => kind === 'run-command').map(({ command }) => command),
  );
}

describe('the diagnostics of a successful migrate', () => {
  it.each([
    { state: 'up to date', deployed: { databaseAt: HEAD, ref: {} }, applied: 0 },
    { state: 'behind', deployed: { databaseAt: MIDDLE, ref: {} }, applied: 1 },
    { state: 'new', deployed: { ref: {} }, applied: 2 },
    {
      state: 'given other policies and nothing else',
      deployed: {
        databaseAt: HEAD,
        ref: { policies: { change: ['migrate'] } },
        permitPolicyChange: true,
      },
      applied: 0,
    },
  ] satisfies readonly { state: string; deployed: Deploy; applied: number }[])(
    'name a data-only migration the ref does not require, on a database that is $state',
    async ({ deployed, applied }) => {
      const value = await deploy(await project(HEAD), deployed);

      expect(value).toMatchObject({
        migrationsApplied: applied,
        diagnostics: [
          {
            code: 'MIGRATION.DATA_CHANGE_NOT_RUN',
            severity: 'warn',
            summary: `This deploy did not run migration ${FILL}`,
            docsUrl: `${ERROR_REFERENCE}#MIGRATION.DATA_CHANGE_NOT_RUN`,
            meta: { dirName: FILL, invariants: ['values-filled'], ref: { name: 'production' } },
          },
        ],
      });
      expect(commandsOf(value)).toEqual(RUN_IT_COMMANDS);
    },
  );

  it('tell a warning from information by severity', async () => {
    const app = await project(HEAD);
    const severity = async () =>
      (await deploy(app, { databaseAt: HEAD, ref: {} })).diagnostics?.map((each) => each.severity);

    expect(await severity()).toEqual(['warn']);
    await writeRef(join(app.dir, 'app', 'refs'), 'staging', {
      hash: HEAD,
      invariants: ['values-filled'],
    });
    expect(await severity()).toEqual(['info']);
  });

  it('go by the ref the caller passed, not by the file of the same name', async () => {
    const app = await project(HEAD);
    await writeRef(join(app.dir, 'app', 'refs'), 'production', {
      hash: HEAD,
      invariants: ['values-filled'],
    });

    const { diagnostics } = await deploy(app, { databaseAt: HEAD, ref: {} });

    expect(diagnostics).toMatchObject([
      {
        severity: 'warn',
        why: expect.stringContaining('Ref `production` does not require "values-filled".'),
      },
    ]);
    expect(diagnostics?.[0]?.meta).not.toHaveProperty('requiredBy');
  });

  it('say that a migration can no longer run once the deploy has left its contract', async () => {
    const value = await deploy(await project(MIDDLE), { databaseAt: MIDDLE, ref: {} });

    expect(value.diagnostics).toMatchObject([
      {
        why: expect.stringContaining('The database has now left that contract'),
        nextActions: [
          {
            kind: 'user-choice',
            label:
              'If the data change is still needed and the data it reads is still there, write it again, with the same `invariantId`, in a new migration at the contract the database is at now',
          },
          { kind: 'user-choice' },
        ],
      },
    ]);
  });

  it.each([
    { why: 'every migration ran', fillAt: undefined, deployed: { ref: {} } },
    {
      why: 'the deploy ran the data change',
      fillAt: HEAD,
      deployed: { databaseAt: HEAD, ref: { invariants: ['values-filled'] } },
    },
    {
      why: 'the database records the data change',
      fillAt: HEAD,
      deployed: { databaseAt: HEAD, recorded: ['values-filled'], ref: {} },
    },
  ])('are absent when $why', async ({ fillAt, deployed }) => {
    expect(await deploy(await project(fillAt), deployed)).not.toHaveProperty('diagnostics');
  });

  it('are absent when no ref is named, once a ref requires the data change', async () => {
    const app = await project(HEAD);
    expect((await deploy(app, { databaseAt: HEAD })).diagnostics).toMatchObject([
      { code: 'MIGRATION.DATA_CHANGE_NOT_RUN', severity: 'warn' },
    ]);

    await writeRef(join(app.dir, 'app', 'refs'), 'production', {
      hash: HEAD,
      invariants: ['values-filled'],
    });

    expect(await deploy(app, { databaseAt: HEAD })).not.toHaveProperty('diagnostics');
  });

  it('name an unreadable snapshot, which the listener receives too, before a skipped migration', async () => {
    const app = await project(HEAD);
    await writeFile(join(contractSnapshotDir(app.dir, MIDDLE), 'contract.json'), '{ nope');
    const heard: string[] = [];

    const value = await deploy(app, {
      ref: {},
      onUnrecordedSnapshot: ({ dirName }) => heard.push(dirName),
    });

    expect(value.diagnostics).toMatchObject([
      {
        code: 'MIGRATION.SNAPSHOT_UNRECORDED',
        severity: 'warn',
        summary: `Could not read the contract snapshot migrations/snapshots/${MIDDLE}/contract.json, where the migration app/20260101T0000_initial ends`,
        why: expect.stringContaining(
          '. When db migrate applies that migration, the database records no contract for it, unless it already holds one for the same contract, for example from an earlier migration that reached it; without one, Prisma Studio and the Console cannot show the schema it leads to, nor what the next migration changes. Restoring the snapshot repairs only the file: it does not record the contract for a migration already applied.',
        ),
        where: { path: `migrations/snapshots/${MIDDLE}/contract.json` },
        docsUrl: `${ERROR_REFERENCE}#MIGRATION.SNAPSHOT_UNRECORDED`,
      },
      { code: 'MIGRATION.DATA_CHANGE_NOT_RUN' },
    ]);
    expect(heard).toEqual(['20260101T0000_initial']);
    expect((await deploy(app, { ref: {} })).diagnostics, 'with no listener').toEqual(
      value.diagnostics,
    );
  });
});
