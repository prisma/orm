import { mkdir, rm } from 'node:fs/promises';
import type { Contract, ContractSignatureRecord } from '@internal/contract/types';
import type {
  ControlDriverInstance,
  ControlFamilyInstance,
  LeftoverSignature,
  LeftoverSignatureNotRemoved,
  MigrationPlanOperation,
  MigrationRunner,
  TargetMigrationsCapability,
} from '@internal/framework-components/control';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { computeMigrationHash } from '@internal/migration-tools/hash';
import { writeMigrationPackage } from '@internal/migration-tools/io';
import type { MigrationMetadata } from '@internal/migration-tools/metadata';
import type { NamedRef } from '@internal/migration-tools/refs';
import { blindCast } from '@internal/utils/casts';
import { ok } from '@internal/utils/result';
import { createSqlContract } from '@repo/test-utils';
import { join } from 'pathe';
import { afterEach, describe, expect, it } from 'vitest';
import { executeMigrate } from '../../src/control-api/operations/migrate';
import type { MigrateSuccess } from '../../src/control-api/types';
import { leftoverSignatureBlocks, migrationResultBlocks } from '../../src/orm/db/migration-blocks';
import { dbMigrateApplyOutputOf } from '../../src/orm/output/db';
import type { CliInvocation } from '../../src/utils/printed-command';
import { databaseConfig } from '../helpers/database-config';
import { createTestProjectDir } from '../utils/test-project-dir';
import { stubContractSerializer } from './contract-serializer-stub';

const INVOCATION: CliInvocation = { cwd: '/app', configPath: undefined, dbGiven: false };

const APP_CONTRACT: Contract = createSqlContract();
const APP_HEAD = APP_CONTRACT.storage.storageHash;
const LEFTOVER_HASH = 'a'.repeat(64);
const LEFTOVER: LeftoverSignature = { space: 'pgvector', storageHash: LEFTOVER_HASH };

const CREATE_TABLE: MigrationPlanOperation = {
  id: 'table.post',
  label: 'Create table post',
  operationClass: 'additive',
};

const projectDirs: string[] = [];
let lastSuccess: MigrateSuccess | undefined;

afterEach(async () => {
  await Promise.all(projectDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function migrationsDirWithLeftoverSnapshot(): Promise<string> {
  const projectDir = createTestProjectDir('migrate-leftover-signatures');
  projectDirs.push(projectDir);
  const migrationsDir = join(projectDir, 'migrations');
  const ops = [CREATE_TABLE];
  const base: Omit<MigrationMetadata, 'migrationHash'> = {
    from: EMPTY_CONTRACT_HASH,
    to: APP_HEAD,
    providedInvariants: [],
    createdAt: '2026-01-01T00:00:00.000Z',
  };
  await writeMigrationPackage(
    join(migrationsDir, 'app', '20260101T0000_initial'),
    { ...base, migrationHash: computeMigrationHash(base, ops) },
    ops,
  );
  await mkdir(join(migrationsDir, 'snapshots', LEFTOVER_HASH), { recursive: true });
  return migrationsDir;
}

function signatureAt(storageHash: string): ContractSignatureRecord {
  return { storageHash, profileHash: '', updatedAt: new Date(0), invariants: [] };
}

async function migrate(args: {
  readonly appAt: string | undefined;
  readonly ref?: NamedRef;
  readonly removes?: (given: readonly LeftoverSignature[]) => readonly LeftoverSignature[];
  readonly reportsNotRemoved?: readonly LeftoverSignatureNotRemoved[];
  readonly reportsNoRemovals?: boolean;
}) {
  const migrationsDir = await migrationsDirWithLeftoverSnapshot();
  const given: (readonly LeftoverSignature[] | undefined)[] = [];
  const runner: MigrationRunner<'sql', 'postgres'> = {
    execute: async ({ perSpaceOptions, leftoverSignatures }) => {
      given.push(leftoverSignatures);
      return ok({
        perSpaceResults: perSpaceOptions.map((option) => ({
          space: option.space,
          value: {
            operationsPlanned: option.plan.operations.length,
            operationsExecuted: option.plan.operations.length,
          },
        })),
        ...(args.reportsNoRemovals === true
          ? {}
          : { removedSignatures: (args.removes ?? ((all) => all))(leftoverSignatures ?? []) }),
        ...(args.reportsNotRemoved === undefined
          ? {}
          : { signaturesNotRemoved: args.reportsNotRemoved }),
      });
    },
  };
  const signatures = new Map([
    ...(args.appAt === undefined ? [] : [['app', signatureAt(args.appAt)] as const]),
    ['pgvector', signatureAt(LEFTOVER_HASH)] as const,
  ]);
  const familyInstance = blindCast<
    ControlFamilyInstance<'sql', unknown>,
    'executeMigrate reads only these family members'
  >({
    familyId: 'sql',
    signatureLocation: 'prisma.signatures',
    databaseConfigLocation: 'the table prisma.config',
    deserializeContract: (json: unknown) => json,
    readAllSignatures: async () => signatures,
    readDatabaseConfig: async () => databaseConfig(),
    accessChangesOf: () => [],
  });
  const result = await executeMigrate({
    driver: blindCast<ControlDriverInstance<'sql', 'postgres'>, 'never queried'>({}),
    invocation: { cwd: '/work/app', configPath: undefined, dbGiven: true },
    familyInstance,
    contract: APP_CONTRACT,
    migrations: blindCast<
      TargetMigrationsCapability<'sql', 'postgres', ControlFamilyInstance<'sql', unknown>>,
      'executeMigrate only creates a runner'
    >({ createRunner: () => runner }),
    frameworkComponents: [],
    contractSerializer: stubContractSerializer,
    migrationsDir,
    extensions: [],
    targetId: 'postgres',
    ...(args.ref === undefined ? {} : { target: { kind: 'ref', ref: args.ref } }),
    ...(args.ref === undefined ? {} : { permitPolicyChange: true }),
  });
  const value = result.ok ? result.value : undefined;
  if (value !== undefined) lastSuccess = value;
  return {
    given,
    removed: value?.removedSignatures,
    notRemoved: value?.signaturesNotRemoved,
    summary: value?.summary,
  };
}

describe('executeMigrate and a signature of a space the project no longer has', () => {
  it('passes it to the runner when migrations run, and reports it removed', async () => {
    expect(await migrate({ appAt: undefined })).toMatchObject({
      given: [[LEFTOVER]],
      removed: [LEFTOVER],
      notRemoved: undefined,
    });
  });

  it('passes it to the runner on a run that records only the policies', async () => {
    expect(
      await migrate({
        appAt: APP_HEAD,
        ref: {
          name: 'production',
          hash: APP_HEAD,
          invariants: [],
          policies: { change: ['migrate'] },
        },
      }),
    ).toMatchObject({
      given: [[LEFTOVER]],
      removed: [LEFTOVER],
      summary: 'Policies updated: change: migrate',
    });
  });

  it('leaves it when nothing is pending, since no runner runs', async () => {
    expect(await migrate({ appAt: APP_HEAD })).toEqual({
      given: [],
      removed: undefined,
      notRemoved: undefined,
      summary: 'Already up to date',
    });
  });

  it('reports a row the runner skipped as changed after it was read', async () => {
    expect(await migrate({ appAt: undefined, removes: () => [] })).toMatchObject({
      given: [[LEFTOVER]],
      removed: undefined,
      notRemoved: [
        { ...LEFTOVER, reason: 'Another process changed or removed it while this command ran.' },
      ],
    });
  });

  it('says a runner that reports no removals does not remove the row, not that another process changed it', async () => {
    expect(await migrate({ appAt: undefined, reportsNoRemovals: true })).toMatchObject({
      notRemoved: [
        {
          ...LEFTOVER,
          reason:
            'The migration runner for this database does not remove the signatures of extensions a project no longer uses.',
          next: 'db-sign',
        },
      ],
    });
    const result = await migrate({ appAt: undefined, reportsNoRemovals: true });
    expect(
      leftoverSignatureBlocks(
        result.notRemoved,
        'not removed after apply',
        new Set(),
        INVOCATION,
      ).map((block) => Reflect.get(block, 'text')),
    ).toEqual([
      'The migration was applied, but Prisma did not remove the signature of extension "pgvector", which is no longer in `extensions`. The migration runner for this database does not remove the signatures of extensions a project no longer uses. Run `{bin} db sign` to remove it.',
    ]);
  });

  it('carries the cause the runner gives for a row it could not remove to --json and to a person', async () => {
    const result = await migrate({
      appAt: undefined,
      removes: () => [],
      reportsNotRemoved: [{ ...LEFTOVER, reason: 'connection lost' }],
    });
    const json = dbMigrateApplyOutputOf(lastSuccess as MigrateSuccess, null);
    const human = leftoverSignatureBlocks(
      result.notRemoved,
      'not removed after apply',
      new Set(),
      INVOCATION,
    );

    expect({
      notRemoved: result.notRemoved,
      json: json.signaturesNotRemoved,
      human: human.map((block) => Reflect.get(block, 'text')),
    }).toEqual({
      notRemoved: [{ ...LEFTOVER, reason: 'connection lost', next: 'db-verify' }],
      json: [{ spaceId: 'pgvector', storageHash: LEFTOVER_HASH, reason: 'connection lost' }],
      human: [
        'The migration was applied, but Prisma did not remove the signature of extension "pgvector", which is no longer in `extensions`. connection lost. Run `{bin} db verify` to see whether it is still there.',
      ],
    });
  });

  describe('for an extension still in `extensions` whose package no longer keeps its own migrations', () => {
    const configured = new Set(['pgvector']);
    const text = (blocks: readonly unknown[]) =>
      blocks.map((block) => Reflect.get(Object(block), 'text'));

    it('says the database objects stay and the contract declares the extension, not to drop them', () => {
      expect(text(leftoverSignatureBlocks([LEFTOVER], 'removed', configured, INVOCATION))).toEqual([
        'Removed the signature of extension "pgvector", whose package no longer keeps its own migrations: the record Prisma keeps of the contract its part of the database is at. The database objects it created stay. A later `db update` can drop those that no contract declares. A database extension such a package needs is declared by your contract now.',
      ]);
    });

    it('splits a removed extension from a still configured one', () => {
      expect(
        text(
          leftoverSignatureBlocks(
            [LEFTOVER, { space: 'audit', storageHash: LEFTOVER_HASH }],
            'would remove',
            configured,
            INVOCATION,
          ),
        ),
      ).toEqual([
        'Would remove the signature of extension "pgvector", whose package no longer keeps its own migrations: the record Prisma keeps of the contract its part of the database is at. The database objects it created stay. A later `db update` can drop those that no contract declares. A database extension such a package needs is declared by your contract now.',
        'Would remove the signature of extension "audit", which is no longer in `extensions`: the record Prisma keeps of the contract its part of the database is at. The database objects it created stay in the database; drop them yourself if you no longer need them. A later `db update` can drop those that no contract declares.',
      ]);
    });

    it('names the cause without saying the extension left `extensions` when a row was not removed', () => {
      expect(
        text(
          leftoverSignatureBlocks(
            [{ ...LEFTOVER, reason: 'connection lost', next: 'db-sign' }],
            'not removed after sign',
            configured,
            INVOCATION,
          ),
        ),
      ).toEqual([
        'The database was signed, but Prisma did not remove the signature of extension "pgvector", whose package no longer keeps its own migrations. connection lost. Run `{bin} db sign` to remove it.',
      ]);
    });
  });

  describe('in a run that can drop what no contract declares, as `db update` can', () => {
    const textOf = (tense: 'removed' | 'would remove', configured: readonly string[]) =>
      leftoverSignatureBlocks(
        [LEFTOVER],
        tense,
        new Set(configured),
        INVOCATION,
        'dropped-by-this-run',
      ).map((block) => Reflect.get(block, 'text'));

    it('says in a dry run that an apply drops the listed objects, and how to keep one', () => {
      expect(textOf('would remove', [])).toEqual([
        'Would remove the signature of extension "pgvector", which is no longer in `extensions`: the record Prisma keeps of the contract its part of the database is at. An apply drops any object it created that is listed as a drop above, because no contract declares it. To keep the object, declare it in your own contract first, with its indexes. Everything else it created stays in the database; drop it yourself if you no longer need it.',
      ]);
    });

    it('says after an apply that the listed objects are gone', () => {
      expect(textOf('removed', [])).toEqual([
        'Removed the signature of extension "pgvector", which is no longer in `extensions`: the record Prisma keeps of the contract its part of the database is at. Any object it created that is listed as a drop above is gone, because no contract declares it. Everything else it created stays in the database; drop it yourself if you no longer need it.',
      ]);
    });

    it('does not suggest dropping the others for an extension still in `extensions`', () => {
      expect(textOf('removed', ['pgvector'])).toEqual([
        'Removed the signature of extension "pgvector", whose package no longer keeps its own migrations: the record Prisma keeps of the contract its part of the database is at. Any object it created that is listed as a drop above is gone, because no contract declares it. Everything else it created stays. A database extension such a package needs is declared by your contract now.',
      ]);
    });
  });

  it.each([
    { command: 'db update', operationClass: 'destructive', says: 'An apply drops any object' },
    { command: 'db update', operationClass: 'widening', says: 'An apply drops any object' },
    {
      command: 'db update',
      operationClass: 'additive',
      says: 'The database objects it created stay',
    },
    {
      command: 'db init',
      operationClass: 'additive',
      says: 'The database objects it created stay',
    },
  ] as const)(
    '$command with a $operationClass operation says "$says"',
    ({ command, operationClass, says }) => {
      const blocks = migrationResultBlocks(
        {
          mode: 'plan',
          plan: {
            destination: { storageHash: APP_HEAD },
            operations: [{ id: 'one', label: 'One operation', operationClass }],
          },
          signaturesToRemove: [LEFTOVER],
          advancedRef: null,
          plannedAdvanceRef: null,
          summary: '',
        },
        INVOCATION,
        undefined,
        new Set(),
        command,
      );

      expect(blocks).toContainEqual(
        expect.objectContaining({ kind: 'summary', text: expect.stringContaining(says) }),
      );
    },
  );

  it('repeats --db in the command it prints when the run was given one', () => {
    const [block] = leftoverSignatureBlocks(
      [{ ...LEFTOVER, reason: 'connection lost', next: 'db-sign' }],
      'not removed after sign',
      new Set(),
      { cwd: '/app', configPath: undefined, dbGiven: true },
    );
    expect(Reflect.get(Object(block), 'text')).toContain(
      'Run `{bin} db sign --db <url>` to remove it.',
    );
  });
});
