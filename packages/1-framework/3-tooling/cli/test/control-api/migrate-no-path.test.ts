import { mkdir, rm } from 'node:fs/promises';
import type {
  Contract,
  ContractSignatureRecord,
  LedgerEntryRecord,
} from '@internal/contract/types';
import type {
  ControlDriverInstance,
  ControlFamilyInstance,
  MigrationPlanOperation,
  TargetMigrationsCapability,
} from '@internal/framework-components/control';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { computeMigrationHash } from '@internal/migration-tools/hash';
import { writeMigrationPackage } from '@internal/migration-tools/io';
import type { MigrationMetadata } from '@internal/migration-tools/metadata';
import { reconstructGraph } from '@internal/migration-tools/migration-graph';
import type { NamedRef } from '@internal/migration-tools/refs';
import { blindCast } from '@internal/utils/casts';
import { createSqlContract } from '@repo/test-utils';
import { join } from 'pathe';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildPathNotFoundFailure,
  executeMigrate,
  neverPlannedSpaceFailure,
  planEndOf,
  unreachableSpaceFailure,
} from '../../src/control-api/operations/migrate';
import type { CliInvocation } from '../../src/utils/printed-command';
import { databaseConfig } from '../helpers/database-config';
import { reference } from '../utils/plan-origins';
import { createTestProjectDir } from '../utils/test-project-dir';
import { stubContractSerializer } from './contract-serializer-stub';

const DEFAULT = { kind: 'default' } as const;

const APP_CONTRACT: Contract = createSqlContract();
const APP_HEAD = APP_CONTRACT.storage.storageHash;
const DELETED = `sha256:${'d'.repeat(64)}`;
const ELSEWHERE = `sha256:${'e'.repeat(64)}`;

const CREATE_TABLE: MigrationPlanOperation = {
  id: 'table.post',
  label: 'Create table post',
  operationClass: 'additive',
};

const projectDirs: string[] = [];

afterEach(async () => {
  await Promise.all(projectDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

/** A project whose app space carries one migration ∅ → `to`; returns its directory. */
async function projectWithOneAppEdge(to: string = APP_HEAD): Promise<string> {
  const projectDir = createTestProjectDir('migrate-no-path');
  projectDirs.push(projectDir);
  const ops = [CREATE_TABLE];
  const base: Omit<MigrationMetadata, 'migrationHash'> = {
    from: EMPTY_CONTRACT_HASH,
    to,
    providedInvariants: [],
    createdAt: '2026-01-01T00:00:00.000Z',
  };
  await writeMigrationPackage(
    join(projectDir, 'migrations', 'app', '20260101T0000_initial'),
    { ...base, migrationHash: computeMigrationHash(base, ops) },
    ops,
  );
  return projectDir;
}

function signatureAt(storageHash: string): ContractSignatureRecord {
  return {
    storageHash,
    profileHash: '',
    updatedAt: new Date(0),
    invariants: [],
  };
}

function applied(migrationName: string, from: string | null, to: string): LedgerEntryRecord {
  return {
    space: 'app',
    migrationName,
    migrationHash: `sha256:${migrationName}`,
    from,
    to,
    appliedAt: new Date(0),
    operationCount: 1,
  };
}

function fakeFamily(args: {
  readonly signatures: ReadonlyMap<string, ContractSignatureRecord>;
  readonly ledger: readonly LedgerEntryRecord[];
  readonly policies: unknown;
}): ControlFamilyInstance<'sql', unknown> {
  const used: Pick<
    ControlFamilyInstance<'sql', unknown>,
    'familyId' | 'deserializeContract' | 'readAllSignatures' | 'readLedger' | 'readDatabaseConfig'
  > = {
    familyId: 'sql',
    deserializeContract: (json) =>
      blindCast<Contract, 'the snapshots in this test are written from Contract values'>(json),
    readAllSignatures: async () => args.signatures,
    readDatabaseConfig: async () => databaseConfig(args.policies),
    readLedger: async ({ space }) => args.ledger.filter((entry) => entry.space === space),
  };
  return blindCast<
    ControlFamilyInstance<'sql', unknown>,
    'executeMigrate reads only the family members picked above'
  >(used);
}

function invocationIn(projectDir: string): CliInvocation {
  return { cwd: projectDir, configPath: undefined, dbGiven: true };
}

function migrate(args: {
  readonly projectDir: string;
  readonly signatures: ReadonlyMap<string, ContractSignatureRecord>;
  readonly ledger?: readonly LedgerEntryRecord[];
  readonly refHash?: string;
  readonly ref?: NamedRef;
  readonly policies?: unknown;
}) {
  return executeMigrate({
    driver: blindCast<
      ControlDriverInstance<'sql', 'postgres'>,
      'no path is found, so nothing reaches the driver'
    >({ familyId: 'sql', targetId: 'postgres', close: async () => {} }),
    invocation: invocationIn(args.projectDir),
    familyInstance: fakeFamily({
      signatures: args.signatures,
      ledger: args.ledger ?? [],
      policies: args.policies,
    }),
    contract: APP_CONTRACT,
    migrations: blindCast<
      TargetMigrationsCapability<'sql', 'postgres', ControlFamilyInstance<'sql', unknown>>,
      'no path is found, so no runner is created'
    >({}),
    frameworkComponents: [],
    contractSerializer: stubContractSerializer,
    migrationsDir: join(args.projectDir, 'migrations'),
    extensions: [],
    targetId: 'postgres',
    ...(args.refHash === undefined ? {} : { target: { kind: 'hash', hash: args.refHash } }),
    ...(args.ref === undefined ? {} : { target: { kind: 'ref', ref: args.ref } }),
  });
}

describe('executeMigrate with no path to the target', () => {
  it('reports SIGNATURE_NOT_IN_GRAPH, explained by the ledger, when the signature is not in the graph', async () => {
    const projectDir = await projectWithOneAppEdge();

    const result = await migrate({
      projectDir,
      signatures: new Map([['app', signatureAt(DELETED)]]),
      ledger: [
        applied('20260101T0000_initial', null, APP_HEAD),
        applied('20261013T0910_request_description', APP_HEAD, DELETED),
      ],
    });

    expect(result.ok ? undefined : result.failure.toEnvelope()).toEqual({
      ok: false,
      code: 'MIGRATION.SIGNATURE_NOT_IN_GRAPH',
      severity: 'error',
      summary: 'The database has a migration that this checkout does not have',
      why: `The database applied 20261013T0910_request_description, which is not in this checkout. It is usually from another branch that was deployed and is not merged here. Its contract signature names ${DELETED}, which no migration in migrations/app starts or ends at. The last contract it reached that is in the migration graph here is ${APP_HEAD}.`,
      fix: expect.any(String),
      nextActions: [
        { kind: 'run-command', label: 'Fetch every branch', command: 'git fetch --all' },
        {
          kind: 'run-command',
          label: expect.any(String),
          command:
            'git log --all --source --oneline -- migrations/app/20261013T0910_request_description',
        },
        { kind: 'user-choice', label: expect.stringContaining('Keep both sides') },
        {
          kind: 'run-command',
          label: expect.stringContaining('copy your data changes into its migration.ts'),
          command: '{bin} migration plan --from 20261013T0910_request_description --name <name>',
        },
        {
          kind: 'user-choice',
          label: expect.stringContaining(
            'this database has been changed by migrations. Unless its history does not need to be kept, as for a preview database, author migrations',
          ),
        },
      ],
      meta: {
        spaceId: 'app',
        signature: { storageHash: DELETED },
        targetHash: APP_HEAD,
        change: ['migrate', 'reconcile'],
        lastGraphHash: APP_HEAD,
        missingMigrations: ['20261013T0910_request_description'],
      },
    });
  });

  it('reports SIGNATURE_NOT_IN_GRAPH when every migration was deleted and the database has a signature', async () => {
    const projectDir = createTestProjectDir('migrate-no-path');
    projectDirs.push(projectDir);
    await mkdir(join(projectDir, 'migrations', 'app'), { recursive: true });
    const result = await migrate({
      projectDir,
      signatures: new Map([['app', signatureAt(DELETED)]]),
      ledger: [applied('20260101T0000_initial', null, DELETED)],
    });

    expect(result.ok ? undefined : result.failure.toEnvelope()).toEqual({
      ok: false,
      code: 'MIGRATION.SIGNATURE_NOT_IN_GRAPH',
      severity: 'error',
      summary: 'The database has a migration that this checkout does not have',
      why: `The database applied 20260101T0000_initial, which is not in this checkout. It is usually from another branch that was deployed and is not merged here. Its contract signature names ${DELETED}, which no migration in migrations/app starts or ends at.`,
      fix: expect.any(String),
      nextActions: [
        { kind: 'run-command', label: 'Fetch every branch', command: 'git fetch --all' },
        {
          kind: 'run-command',
          label: expect.any(String),
          command: 'git log --all --source --oneline -- migrations/app/20260101T0000_initial',
        },
        { kind: 'user-choice', label: expect.stringContaining('Keep both sides') },
        {
          kind: 'run-command',
          label: expect.stringContaining('copy your data changes into its migration.ts'),
          command: '{bin} migration plan --from 20260101T0000_initial --name <name>',
        },
        {
          kind: 'user-choice',
          label: expect.stringContaining(
            'this database has been changed by migrations. Unless its history does not need to be kept, as for a preview database, author migrations',
          ),
        },
      ],
      meta: {
        spaceId: 'app',
        signature: { storageHash: DELETED },
        targetHash: APP_HEAD,
        change: ['migrate', 'reconcile'],
        missingMigrations: ['20260101T0000_initial'],
      },
    });
  });

  it('offers no db update for a database changed by migrations that records both ways only as the default', async () => {
    const projectDir = await projectWithOneAppEdge();

    const result = await migrate({
      projectDir,
      signatures: new Map([['app', signatureAt(DELETED)]]),
      ledger: [applied('20261013T0910_waiting_list', null, DELETED)],
      policies: {
        change: ['migrate', 'reconcile'],
        dataProtection: {
          dataLoss: 'data-loss-forbidden',
          accessWidening: 'access-widening-with-consent',
        },
      },
    });

    const envelope = result.ok ? undefined : result.failure.toEnvelope();
    expect(envelope?.code).toBe('MIGRATION.SIGNATURE_NOT_IN_GRAPH');
    expect(JSON.stringify(envelope)).not.toContain('db update');
  });

  it('offers db update for a database changed by migrations when the ref it goes to declares that way', async () => {
    const projectDir = await projectWithOneAppEdge();

    const result = await migrate({
      projectDir,
      signatures: new Map([['app', signatureAt(DELETED)]]),
      ledger: [applied('20261013T0910_waiting_list', null, DELETED)],
      ref: {
        name: 'staging',
        hash: APP_HEAD,
        invariants: [],
        policies: { change: ['migrate', 'reconcile'] },
      },
    });

    expect(result.ok ? undefined : result.failure.toEnvelope().nextActions?.at(-1)).toMatchObject({
      kind: 'run-command',
      command: '{bin} db update --to staging --dry-run --db <url>',
    });
  });

  it('advises no plan when the target is a hash no migration names and not the emitted contract', async () => {
    const projectDir = await projectWithOneAppEdge();

    const result = await migrate({
      projectDir,
      signatures: new Map([['app', signatureAt(APP_HEAD)]]),
      refHash: ELSEWHERE,
    });

    const envelope = result.ok ? undefined : result.failure.toEnvelope();
    expect(envelope?.code).toBe('MIGRATION.PATH_UNREACHABLE');
    expect(envelope?.nextActions).toEqual([
      {
        kind: 'user-choice',
        label: `No migration records contract ${ELSEWHERE}, and \`migration plan --to\` ends only at a contract a migration records, a ref, or the emitted contract`,
      },
      {
        kind: 'run-command',
        label: 'Inspect the on-disk graph',
        command: '{bin} migration list',
      },
    ]);
  });

  it('advises planning without --to when the unreachable target is the emitted contract', async () => {
    const projectDir = await projectWithOneAppEdge(ELSEWHERE);

    const result = await migrate({
      projectDir,
      signatures: new Map([['app', signatureAt(ELSEWHERE)]]),
    });

    expect(result.ok ? undefined : result.failure.toEnvelope()).toEqual(
      buildPathNotFoundFailure(
        'app',
        ELSEWHERE,
        APP_HEAD,
        { from: reference(ELSEWHERE), to: DEFAULT },
        invocationIn(projectDir),
      ).toEnvelope(),
    );
  });

  it('advises naming a ref target by its name', async () => {
    const projectDir = await projectWithOneAppEdge();

    const result = await migrate({
      projectDir,
      signatures: new Map([['app', signatureAt(APP_HEAD)]]),
      ref: { name: 'production', hash: ELSEWHERE, invariants: [] },
    });

    expect(result.ok ? undefined : result.failure.toEnvelope()).toEqual(
      buildPathNotFoundFailure(
        'app',
        APP_HEAD,
        ELSEWHERE,
        { from: reference(APP_HEAD), to: reference('production') },
        invocationIn(projectDir),
      ).toEnvelope(),
    );
  });

  it('advises planning from where the history ends when the database has no contract signature', async () => {
    const projectDir = await projectWithOneAppEdge(ELSEWHERE);

    const result = await migrate({ projectDir, signatures: new Map() });

    expect(result.ok ? undefined : result.failure.toEnvelope()).toEqual(
      buildPathNotFoundFailure(
        'app',
        EMPTY_CONTRACT_HASH,
        APP_HEAD,
        {
          from: reference(ELSEWHERE),
          to: DEFAULT,
          position: { kind: 'unmarked' },
          startsAfterUnapplied: true,
        },
        invocationIn(projectDir),
      ).toEnvelope(),
    );
  });

  it('advises installing another version of the extension when an extension space has no path', () => {
    const failure = unreachableSpaceFailure(
      { spaceId: 'pgvector', fromHash: DELETED, targetHash: ELSEWHERE },
      {
        appSpaceId: 'app',
        appSpace: { graph: reconstructGraph([]), refs: {} },
        target: undefined,
        invocation: {
          ...invocationIn('/project'),
          rerunArgs: ['--to', 'production', '--advance-ref', 'production'],
        },
        change: undefined,
      },
    );

    expect(failure.toEnvelope()).toMatchObject({
      code: 'MIGRATION.PATH_UNREACHABLE',
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'Install a version of the extension whose migrations start from the contract the database is at',
        },
        {
          kind: 'run-command',
          label: 'List the migrations of extension space "pgvector"',
          command: '{bin} migration list --space pgvector',
        },
        {
          kind: 'run-command',
          label: 'Run db migrate again',
          command: '{bin} db migrate --to production --advance-ref production --db <url>',
        },
      ],
      meta: {
        kind: 'pathUnreachable',
        spaceId: 'pgvector',
        fromHash: DELETED,
        targetHash: ELSEWHERE,
      },
    });
  });

  it('plans the first migration from @empty as a command when the signature of the database names the empty contract', () => {
    const failure = neverPlannedSpaceFailure(
      {
        spaceId: 'app',
        liveSignature: null,
        targetHash: APP_HEAD,
        position: { kind: 'contract', hash: EMPTY_CONTRACT_HASH },
      },
      {
        appSpaceId: 'app',
        appSpace: { graph: reconstructGraph([]), refs: {}, emittedHash: APP_HEAD },
        migrationsDir: 'migrations',
        target: undefined,
        invocation: invocationIn('/p'),
        change: undefined,
      },
    );

    expect(failure.toEnvelope().nextActions?.[0]).toEqual({
      kind: 'run-command',
      label: 'Plan the missing edge',
      command: '{bin} migration plan --from @empty',
    });
  });

  it('advises installing a version that ships migrations when an extension space has none', () => {
    const failure = neverPlannedSpaceFailure(
      { spaceId: 'pgvector', liveSignature: null, targetHash: ELSEWHERE },
      {
        appSpaceId: 'app',
        appSpace: { graph: reconstructGraph([]), refs: {} },
        migrationsDir: 'migrations',
        target: undefined,
        invocation: invocationIn('/project'),
        change: undefined,
      },
    );

    expect(failure.toEnvelope()).toMatchObject({
      code: 'MIGRATION.PATH_UNREACHABLE',
      summary: 'No on-disk migrations for extension space "pgvector"',
      nextActions: [
        {
          kind: 'user-choice',
          label: 'Install a version of the extension that ships its migrations',
        },
        {
          kind: 'run-command',
          label: 'List the migrations of extension space "pgvector"',
          command: '{bin} migration list --space pgvector',
        },
        {
          kind: 'run-command',
          label: 'Run db migrate again',
          command: '{bin} db migrate --db <url>',
        },
      ],
      meta: { kind: 'neverPlanned', spaceId: 'pgvector', targetHash: ELSEWHERE },
    });
  });

  it('advises the first migration as a choice for an empty database when the application space has none and the database no signature', () => {
    const failure = neverPlannedSpaceFailure(
      { spaceId: 'app', liveSignature: null, targetHash: ELSEWHERE },
      {
        appSpaceId: 'app',
        appSpace: { graph: reconstructGraph([]), refs: {} },
        migrationsDir: 'migrations',
        target: undefined,
        invocation: invocationIn('/project'),
        change: undefined,
      },
    );

    expect(failure.toEnvelope()).toMatchObject({
      nextActions: expect.arrayContaining([
        expect.objectContaining({
          kind: 'user-choice',
          label: expect.stringContaining(
            'Plan the missing edge with `{bin} migration plan --from @empty`. The database has no contract signature',
          ),
        }),
        expect.objectContaining({
          label: expect.stringContaining('record it with `{bin} db sign --db <url>`, then plan'),
        }),
      ]),
      meta: { kind: 'neverPlanned', spaceId: 'app', targetHash: ELSEWHERE },
    });
  });

  it('offers no db sign to adopt a database with no signature whose change policy permits only migrations', () => {
    const failure = neverPlannedSpaceFailure(
      { spaceId: 'app', liveSignature: null, targetHash: ELSEWHERE },
      {
        appSpaceId: 'app',
        appSpace: { graph: reconstructGraph([]), refs: {} },
        migrationsDir: 'migrations',
        target: undefined,
        invocation: invocationIn('/project'),
        change: ['migrate'],
      },
    );

    const envelope = failure.toEnvelope();
    expect(JSON.stringify(envelope)).not.toContain('db sign --db');
    expect(envelope.nextActions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          label: expect.stringContaining(
            "This database's change policy permits only migrations, so `db sign` cannot adopt it: if it is not empty, report it to whoever owns the database",
          ),
        }),
      ]),
    );
  });

  it('plans to the ref db migrate was given when the application space has no migrations', () => {
    const failure = neverPlannedSpaceFailure(
      { spaceId: 'app', liveSignature: null, targetHash: ELSEWHERE },
      {
        appSpaceId: 'app',
        appSpace: { graph: reconstructGraph([]), refs: {}, emittedHash: APP_HEAD },
        migrationsDir: 'migrations',
        target: { kind: 'ref', ref: { name: 'production', hash: ELSEWHERE, invariants: [] } },
        invocation: { ...invocationIn('/project'), rerunArgs: ['--to', 'production'] },
        change: undefined,
      },
    );

    expect(JSON.stringify(failure.toEnvelope().nextActions)).toContain(
      '{bin} migration plan --from @empty --to production',
    );
    expect(failure.toEnvelope().nextActions).toContainEqual(
      expect.objectContaining({
        label: expect.stringContaining('`{bin} db migrate --to production --db <url>`'),
      }),
    );
  });

  it('prints no plan when db migrate was given a contract no migration records and the application space has none', () => {
    const failure = neverPlannedSpaceFailure(
      { spaceId: 'app', liveSignature: null, targetHash: ELSEWHERE },
      {
        appSpaceId: 'app',
        appSpace: { graph: reconstructGraph([]), refs: {}, emittedHash: APP_HEAD },
        migrationsDir: 'migrations',
        target: { kind: 'hash', hash: ELSEWHERE },
        invocation: invocationIn('/project'),
        change: undefined,
      },
    );

    const envelope = failure.toEnvelope();
    expect(JSON.stringify(envelope)).not.toContain('{bin} migration plan');
    expect(envelope.nextActions).toEqual([
      {
        kind: 'user-choice',
        label: `No migration records contract ${ELSEWHERE}, and \`migration plan --to\` ends only at a contract a migration records, a ref, or the emitted contract`,
      },
      { kind: 'run-command', label: 'Inspect the on-disk graph', command: '{bin} migration list' },
    ]);
  });

  it('maps the target db migrate was given to where migration plan ends', () => {
    expect([
      planEndOf({ kind: 'hash', hash: APP_HEAD }),
      planEndOf({ kind: 'ref', ref: { name: 'production', hash: APP_HEAD, invariants: [] } }),
      planEndOf(undefined),
    ]).toEqual([
      { kind: 'contract', hash: APP_HEAD },
      { kind: 'ref', name: 'production' },
      { kind: 'emitted' },
    ]);
  });

  describe('when the plan starts after migrations the database has not applied', () => {
    const FIRST = `sha256:${'a'.repeat(64)}`;
    const graph = reconstructGraph([
      {
        dirName: '20260101T0000_initial',
        metadata: {
          migrationHash: 'sha256:initial',
          from: EMPTY_CONTRACT_HASH,
          to: FIRST,
          providedInvariants: [],
          createdAt: '2026-01-01T00:00:00.000Z',
        },
        ops: [CREATE_TABLE],
      },
    ]);
    const ADOPT_FIRST =
      'The database has no contract signature, so `db migrate` applies the migrations on disk from the first one, which fits only an empty database. A database that is not empty needs adopting first: record the contract it is at with `{bin} db sign <contract> --db <url>`, naming the migration whose result it matches (`{bin} migration list` shows them), and `db migrate` then applies only the migrations after it';
    const CARRY =
      'If you planned this change before, copy its data changes from the old migration.ts into the new one, then run that file';
    const CARRY_ACTION = {
      kind: 'run-command',
      label: CARRY,
      command: 'node <migration directory>/migration.ts',
    };
    const MOVE_REF =
      'Leave refs that deploy elsewhere: each moves when you release to its environment. If a ref, such as `production`, deploys to this database, point it at the new migration';
    const MOVE_REF_ACTION = {
      kind: 'run-command',
      label: MOVE_REF,
      command: '{bin} migration ref set <ref> <new migration>',
    };
    const envelopeOf = (
      signatureHash: string | undefined,
      change: readonly ('migrate' | 'reconcile')[] | undefined = undefined,
    ) =>
      unreachableSpaceFailure(
        {
          spaceId: 'app',
          fromHash: signatureHash ?? EMPTY_CONTRACT_HASH,
          targetHash: APP_HEAD,
          position:
            signatureHash === undefined
              ? { kind: 'unmarked' }
              : { kind: 'contract', hash: signatureHash },
        },
        {
          appSpaceId: 'app',
          appSpace: { graph, refs: {}, emittedHash: APP_HEAD },
          target: undefined,
          invocation: invocationIn('/p'),
          change,
        },
      ).toEnvelope();

    it('says the steps are for an empty database, and offers no db sign, when the change policy permits only migrations', () => {
      const envelope = envelopeOf(undefined, ['migrate']);
      const refused =
        "The database has no contract signature, so `db migrate` applies the migrations on disk from the first one, which fits only an empty database. This database's change policy permits only migrations, so `db sign` cannot adopt it: if it is not empty, report it to whoever owns the database";
      expect(envelope.fix?.split('\n').slice(0, 6)).toEqual([
        `${refused}.`,
        'On an empty database, plan the missing edge, then apply it:',
        `  1. {bin} migration plan --from ${FIRST}`,
        `  2. ${CARRY}: node <migration directory>/migration.ts`,
        `  3. ${MOVE_REF}: {bin} migration ref set <ref> <new migration>`,
        '  4. {bin} db migrate --db <url>',
      ]);
      expect(envelope.nextActions?.slice(0, 5)).toEqual([
        {
          kind: 'run-command',
          label: 'Plan the missing edge',
          command: `{bin} migration plan --from ${FIRST}`,
        },
        CARRY_ACTION,
        MOVE_REF_ACTION,
        { kind: 'user-choice', label: `${refused}.` },
        {
          kind: 'run-command',
          label: 'On an empty database, apply it',
          command: '{bin} db migrate --db <url>',
        },
      ]);
      expect(JSON.stringify(envelope)).not.toMatch(/\{bin\} db sign/);
    });

    it('says a database with no signature that is not empty needs adopting before db migrate', () => {
      const envelope = envelopeOf(undefined);
      expect(envelope.fix?.split('\n').slice(0, 6)).toEqual([
        `${ADOPT_FIRST}.`,
        'Plan the missing edge, then apply it:',
        `  1. {bin} migration plan --from ${FIRST}`,
        `  2. ${CARRY}: node <migration directory>/migration.ts`,
        `  3. ${MOVE_REF}: {bin} migration ref set <ref> <new migration>`,
        '  4. {bin} db migrate --db <url>',
      ]);
      expect(envelope.nextActions?.slice(0, 5)).toEqual([
        {
          kind: 'run-command',
          label: 'Plan the missing edge',
          command: `{bin} migration plan --from ${FIRST}`,
        },
        CARRY_ACTION,
        MOVE_REF_ACTION,
        { kind: 'user-choice', label: `${ADOPT_FIRST}.` },
        { kind: 'run-command', label: 'Apply it', command: '{bin} db migrate --db <url>' },
      ]);
    });

    it('says nothing of adopting a database whose signature names the empty contract', () => {
      expect(envelopeOf(EMPTY_CONTRACT_HASH).fix).not.toContain('adopting');
    });
  });

  describe('when the database and the target each have migrations the other lacks', () => {
    const BASE = 'a'.repeat(64);
    const WAITING_LIST = 'b'.repeat(64);
    const OWN = 'c'.repeat(64);
    const LATER = 'd'.repeat(64);
    const edge = (dirName: string, from: string, to: string) => ({
      dirName,
      metadata: {
        migrationHash: `sha256:${dirName}`,
        from,
        to,
        providedInvariants: [],
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      ops: [CREATE_TABLE],
    });
    const twoBranches = [
      edge('20260101T0000_initial', EMPTY_CONTRACT_HASH, BASE),
      edge('20260102T0000_waiting_list', BASE, WAITING_LIST),
      edge('20260103T0000_own', BASE, OWN),
    ];
    const production: NamedRef = { name: 'production', hash: OWN, invariants: [] };
    const envelopeOf = (
      target: Parameters<typeof planEndOf>[0],
      overrides: {
        readonly packages?: Parameters<typeof reconstructGraph>[0];
        readonly rerunArgs?: readonly string[];
        readonly from?: string;
        readonly to?: string;
      } = {},
    ) =>
      unreachableSpaceFailure(
        {
          spaceId: 'app',
          fromHash: overrides.from ?? WAITING_LIST,
          targetHash: overrides.to ?? OWN,
        },
        {
          appSpaceId: 'app',
          appSpace: {
            graph: reconstructGraph(overrides.packages ?? twoBranches),
            refs: { production: { hash: OWN, invariants: [] } },
          },
          target,
          invocation: {
            ...invocationIn('/p'),
            ...(overrides.rerunArgs === undefined ? {} : { rerunArgs: overrides.rerunArgs }),
          },
          change: undefined,
        },
      ).toEnvelope();

    const PLAN =
      "Put both sides' changes in the contract source, run `{bin} contract emit`, and plan again from the database's contract";
    const PLAN_FOR_REF = PLAN.replace('Put', 'If it does: put');
    const STRAIGHT =
      'Only if the database may lose what the target does not have: plan straight to the target';

    it('leads with a plan to the merged contract and moving the ref, and leaves the plan to the ref as it is for last', () => {
      const envelope = envelopeOf(
        { kind: 'ref', ref: production },
        { rerunArgs: ['--to', 'production', '--no-advance-ref'] },
      );

      expect(envelope.why).toContain(
        'The database and the target each have migrations the other lacks. They usually come from two branches.',
      );
      expect(envelope.nextActions).toEqual([
        {
          kind: 'user-choice',
          label:
            "If `production` does not deploy to this database, change nothing: this may be another environment's database. Check `--db`",
        },
        {
          kind: 'run-command',
          label: PLAN_FOR_REF,
          command: `{bin} migration plan --from ${WAITING_LIST} --name <name>`,
        },
        {
          kind: 'run-command',
          label: 'Copy your own data changes into its migration.ts, then run that file',
          command: 'node <migration directory>/migration.ts',
        },
        {
          kind: 'run-command',
          label: 'Point the ref at the new migration',
          command: '{bin} migration ref set production <new migration>',
        },
        {
          kind: 'run-command',
          label: 'Apply it',
          command: '{bin} db migrate --to production --no-advance-ref --db <url>',
        },
        {
          kind: 'run-command',
          label: STRAIGHT,
          command: `{bin} migration plan --from ${WAITING_LIST} --to production`,
        },
      ]);
      expect(envelope.fix).toContain(
        `${PLAN_FOR_REF}:\n  {bin} migration plan --from ${WAITING_LIST} --name <name>`,
      );
    });

    it('applies to the emitted contract when the target was a hash', () => {
      const envelope = envelopeOf({ kind: 'hash', hash: OWN }, { rerunArgs: ['--to', OWN] });

      expect(
        envelope.nextActions?.map((action) => ('command' in action ? action.command : '')),
      ).toEqual([
        `{bin} migration plan --from ${WAITING_LIST} --name <name>`,
        'node <migration directory>/migration.ts',
        '{bin} migration ref set <ref> <new migration>',
        '{bin} db migrate --db <url>',
        `{bin} migration plan --from ${WAITING_LIST} --to ${OWN}`,
      ]);
    });

    it('prints one plan when the target is the emitted contract, which the merge has yet to change', () => {
      const envelope = envelopeOf(undefined);

      expect(
        envelope.nextActions?.map((action) => ('command' in action ? action.command : '')),
      ).toEqual([
        `{bin} migration plan --from ${WAITING_LIST} --name <name>`,
        'node <migration directory>/migration.ts',
        '{bin} migration ref set <ref> <new migration>',
        '{bin} db migrate --db <url>',
      ]);
    });

    it('plans from where the history the database is on ends, and says that migration may already be the plan', () => {
      const envelope = envelopeOf(
        { kind: 'ref', ref: production },
        { packages: [...twoBranches, edge('20260104T0000_later', WAITING_LIST, LATER)] },
      );

      expect(envelope.nextActions?.[1]).toMatchObject({
        label: `${PLAN_FOR_REF}. If the plan finds no changes, the migration is already on disk, so use the newest one. Plan again`,
        command: `{bin} migration plan --from ${LATER} --name <name>`,
      });
    });

    it('applies to the ref when the run did not say with which flags', () => {
      const envelope = envelopeOf({ kind: 'ref', ref: production });

      expect(envelope.nextActions?.[4]).toMatchObject({
        command: '{bin} db migrate --to production --db <url>',
      });
    });

    it('does not say to point the db ref, which records where the database is, at the new migration', () => {
      const envelope = envelopeOf({ kind: 'ref', ref: { ...production, name: 'db' } });

      expect(envelope.nextActions?.[2]).toEqual({
        kind: 'run-command',
        label: 'Apply it',
        command: '{bin} db migrate --db <url>',
      });
      expect(JSON.stringify(envelope)).not.toContain('ref set');
      expect(JSON.stringify(envelope)).not.toContain('does not deploy to');
    });

    it('keeps the plan to the target when the database is at the empty contract, where a history starts', () => {
      const envelope = envelopeOf(
        { kind: 'ref', ref: production },
        {
          from: EMPTY_CONTRACT_HASH,
          packages: [
            edge('20260101T0000_initial', EMPTY_CONTRACT_HASH, BASE),
            edge('20260103T0000_own', WAITING_LIST, OWN),
          ],
        },
      );

      expect(envelope.why).not.toContain('each have migrations the other lacks');
      expect(envelope.nextActions?.[0]).toMatchObject({ label: 'Plan the missing edge' });
    });

    it('plans on top first, and back to the ref last, when the database has already passed the ref', () => {
      const envelope = envelopeOf(
        { kind: 'ref', ref: { ...production, hash: BASE } },
        { to: BASE, rerunArgs: ['--to', 'production'] },
      );

      expect(envelope.why).toContain(
        'The database has already passed the target, which the ref still names.',
      );
      expect(envelope.nextActions).toEqual([
        {
          kind: 'user-choice',
          label:
            "If `production` does not deploy to this database, change nothing: this may be another environment's database. Check `--db`",
        },
        {
          kind: 'run-command',
          label:
            "If it does: put what you want to deploy in the contract source, run `{bin} contract emit`, and plan again from the database's contract. If the plan finds no changes, go on to the ref. Plan again",
          command: `{bin} migration plan --from ${WAITING_LIST} --name <name>`,
        },
        {
          kind: 'run-command',
          label: 'Copy your own data changes into its migration.ts, then run that file',
          command: 'node <migration directory>/migration.ts',
        },
        {
          kind: 'run-command',
          label: 'Point the ref at the new migration, or at a later one that is already on disk',
          command: '{bin} migration ref set production <new migration>',
        },
        {
          kind: 'run-command',
          label: 'Apply it',
          command: '{bin} db migrate --to production --db <url>',
        },
        {
          kind: 'run-command',
          label:
            'Only to go back on purpose, which drops what the database has gained since the target, with its rows: plan back to the target, then apply it as above',
          command: `{bin} migration plan --from ${WAITING_LIST} --to production`,
        },
      ]);
    });

    it('does not ask whether the db ref, which records where the database is, deploys to it', () => {
      const envelope = envelopeOf(
        { kind: 'ref', ref: { name: 'db', hash: BASE, invariants: [] } },
        { to: BASE },
      );

      expect(envelope.nextActions?.[0]).toMatchObject({
        label:
          "Put what you want to deploy in the contract source, run `{bin} contract emit`, and plan again from the database's contract",
      });
    });

    it('keeps the plan to a contract the user named, which is going back on purpose', () => {
      const envelope = envelopeOf({ kind: 'hash', hash: BASE }, { to: BASE });

      expect(envelope.nextActions?.[0]).toEqual({
        kind: 'run-command',
        label: 'Plan the missing edge',
        command: `{bin} migration plan --from ${WAITING_LIST} --to ${BASE}`,
      });
    });
  });

  describe('when no migration plan can author the path', () => {
    const graph = reconstructGraph([
      {
        dirName: '20260101T0000_initial',
        metadata: {
          migrationHash: 'sha256:initial',
          from: EMPTY_CONTRACT_HASH,
          to: APP_HEAD,
          providedInvariants: [],
          createdAt: '2026-01-01T00:00:00.000Z',
        },
        ops: [CREATE_TABLE],
      },
    ]);
    const commandsOf = (from: string, target: string) =>
      unreachableSpaceFailure(
        { spaceId: 'app', fromHash: from, targetHash: target },
        {
          appSpaceId: 'app',
          appSpace: { graph, refs: {} },
          target: target === APP_HEAD ? undefined : { kind: 'hash', hash: target },
          invocation: invocationIn('/p'),
          change: undefined,
        },
      )
        .toEnvelope()
        .nextActions?.flatMap((action) => ('command' in action ? [action.command] : []));

    it('prints no plan from a contract no migration records', () => {
      expect(commandsOf(ELSEWHERE, APP_HEAD)).toEqual(['{bin} migration list']);
    });

    it('prints no plan to the empty contract', () => {
      expect(commandsOf(APP_HEAD, EMPTY_CONTRACT_HASH)).toEqual(['{bin} migration list']);
    });
  });
});
