import {
  type Contract,
  type LedgerEntryRecord,
  UNBOUND_NAMESPACE_ID,
} from '@internal/contract/types';
import type { MigrationPlanOperation } from '@internal/framework-components/control';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import type { OnDiskMigrationPackage } from '@internal/migration-tools/migration-reading';
import { createAggregateContractSpace } from '@internal/migration-tools/test';
import { createSqlContract } from '@repo/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { planEverySpace, planSpacePath } from '../../src/control-api/operations/migrate';

const APP_A = 'a'.repeat(64);
const APP_B = 'b'.repeat(64);
const APP_ELSEWHERE = 'c'.repeat(64);
const APP_DELETED = 'd'.repeat(64);
const EXT_HEAD = 'e'.repeat(64);
const EXT_OLD = 'f'.repeat(64);
const EXT_DELETED = '9'.repeat(64);
const EXT_MIDDLE = '8'.repeat(64);
const APP_OLD_A = '1'.repeat(64);
const APP_OLD_B = '2'.repeat(64);
const EXT_OLD_MIDDLE = '3'.repeat(64);
const EXT_OLD_HEAD = '4'.repeat(64);
const EXT_LATER = '7'.repeat(64);
const EXT_OLD_LATER = '5'.repeat(64);

const CREATE_TABLE: MigrationPlanOperation = {
  id: 'table.post',
  label: 'Create table post',
  operationClass: 'additive',
};

function migration(from: string, to: string, dirName: string): OnDiskMigrationPackage {
  return {
    dirName,
    dirPath: `/work/app/migrations/${dirName}`,
    metadata: {
      migrationHash: `sha256:${dirName}`,
      from,
      to,
      providedInvariants: [],
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    ops: [CREATE_TABLE],
  };
}

function contract(control: 'external' | 'managed'): Contract {
  const base = createSqlContract({
    target: 'postgres',
    storage: {
      namespaces: {
        [UNBOUND_NAMESPACE_ID]: { id: UNBOUND_NAMESPACE_ID, entries: { table: { user: {} } } },
      },
    },
  });
  return control === 'external' ? { ...base, defaultControlPolicy: 'external' } : base;
}

function space(args: {
  readonly spaceId: string;
  readonly packages: readonly OnDiskMigrationPackage[];
  readonly head: string;
  readonly control?: 'external' | 'managed';
}) {
  const resolved = contract(args.control ?? 'managed');
  return createAggregateContractSpace({
    spaceId: args.spaceId,
    packages: args.packages,
    refs: {},
    headRef: { hash: args.head, invariants: [] },
    refsDir: '/work/app/migrations/refs',
    migrationsDir: '/work/app/migrations',
    resolveContract: () => resolved,
    deserializeContract: () => resolved,
  });
}

const app = space({
  spaceId: 'app',
  packages: [
    migration(EMPTY_CONTRACT_HASH, APP_A, '20260101T0000_initial'),
    migration(APP_A, APP_B, '20260102T0000_second'),
  ],
  head: APP_B,
});
const pgvector = space({
  spaceId: 'pgvector',
  packages: [migration(EMPTY_CONTRACT_HASH, EXT_HEAD, '20260101T0000_ext_initial')],
  head: EXT_HEAD,
});
const pgvectorTwoMigrations = space({
  spaceId: 'pgvector',
  packages: [
    migration(EMPTY_CONTRACT_HASH, EXT_MIDDLE, '20260101T0000_ext_initial'),
    migration(EXT_MIDDLE, EXT_HEAD, '20260102T0000_ext_second'),
  ],
  head: EXT_HEAD,
});
const pgvectorThreeMigrations = space({
  spaceId: 'pgvector',
  packages: [
    migration(EMPTY_CONTRACT_HASH, EXT_MIDDLE, '20260101T0000_ext_initial'),
    migration(EXT_MIDDLE, EXT_LATER, '20260102T0000_ext_second'),
    migration(EXT_LATER, EXT_HEAD, '20260103T0000_ext_third'),
  ],
  head: EXT_HEAD,
});
const supabase = space({ spaceId: 'supabase', packages: [], head: EXT_HEAD, control: 'external' });

function signatureAt(storageHash: string) {
  return { storageHash, invariants: [] };
}

const invocation = { cwd: '/work/app', configPath: undefined, dbGiven: false };

function planned(args: {
  readonly extensions: ReadonlyArray<ReturnType<typeof space>>;
  readonly signatures: ReadonlyMap<string, { storageHash: string; invariants: readonly string[] }>;
  readonly appTargetHash?: string;
  readonly readLedger?: (spaceId: string) => Promise<readonly LedgerEntryRecord[]>;
  readonly appTargetRefName?: string;
}) {
  return planEverySpace({
    aggregate: { targetId: 'postgres', app, extensions: args.extensions },
    signatures: args.signatures,
    appTarget: {
      hash: args.appTargetHash ?? APP_B,
      invariants: undefined,
      refName: args.appTargetRefName,
    },
    storageNameOf: (operation) => operation.id,
    accessChangesOf: () => [],
    migrationsDir: '/work/app/migrations',
    invocation,
    readLedger: args.readLedger ?? (async () => []),
    change: ['migrate', 'reconcile'],
    declaredChange: ['migrate', 'reconcile'],
  });
}

function planApp(liveSignature: string, targetHash = APP_B, onSpace = app) {
  return planSpacePath({
    space: onSpace,
    aggregate: { targetId: 'postgres', app: onSpace },
    targetHash,
    refInvariants: undefined,
    liveSignature: signatureAt(liveSignature),
    storageNameOf: (operation) => operation.id,
    accessChangesOf: () => [],
  });
}

describe('planSpacePath with a signature outside the graph', () => {
  it('reports a signature that is not a graph node', () => {
    expect(planApp(APP_DELETED)).toEqual({
      kind: 'signature-outside-graph',
      spaceId: 'app',
      signatureHash: APP_DELETED,
      targetHash: APP_B,
    });
  });

  it('reports the signature of an application space with no migrations', () => {
    const withoutMigrations = space({ spaceId: 'app', packages: [], head: APP_B });

    expect(planApp(APP_DELETED, APP_B, withoutMigrations)).toEqual({
      kind: 'signature-outside-graph',
      spaceId: 'app',
      signatureHash: APP_DELETED,
      targetHash: APP_B,
    });
  });

  it('reports a signature outside the graph even when it is the target', () => {
    expect(planApp(APP_DELETED, APP_DELETED)).toEqual({
      kind: 'signature-outside-graph',
      spaceId: 'app',
      signatureHash: APP_DELETED,
      targetHash: APP_DELETED,
    });
  });

  it('plans the path when the signature is a graph node', () => {
    const outcome = planApp(APP_A);

    expect(
      outcome.kind === 'ok' ? outcome.plan.migrationEdges.map((edge) => edge.dirName) : outcome,
    ).toEqual(['20260102T0000_second']);
  });
});

describe('planEverySpace', () => {
  it('advances an extension that ships no migrations from an older head, reading no ledger', async () => {
    const readLedger = vi.fn(async () => []);

    const result = await planned({
      extensions: [supabase],
      signatures: new Map([
        ['app', signatureAt(APP_B)],
        ['supabase', signatureAt(EXT_OLD)],
      ]),
      readLedger,
    });

    expect(result.ok ? result.value.get('supabase')?.kind : result.failure.code).toBe('ok');
    expect(readLedger).not.toHaveBeenCalled();
  });

  it('refuses for an extension outside its graph before the application space fails to find a path', async () => {
    const result = await planned({
      extensions: [pgvector],
      signatures: new Map([
        ['app', signatureAt(APP_B)],
        ['pgvector', signatureAt(EXT_DELETED)],
      ]),
      appTargetHash: APP_ELSEWHERE,
    });

    expect(result.ok ? undefined : result.failure.toEnvelope()).toMatchObject({
      code: 'MIGRATION.SIGNATURE_NOT_IN_GRAPH',
      meta: { spaceId: 'pgvector', signature: { storageHash: EXT_DELETED }, targetHash: EXT_HEAD },
    });
  });

  it('refuses for the application space first when several spaces are outside their graphs', async () => {
    const result = await planned({
      extensions: [pgvector],
      signatures: new Map([
        ['app', signatureAt(APP_DELETED)],
        ['pgvector', signatureAt(EXT_DELETED)],
      ]),
    });

    expect(result.ok ? undefined : result.failure.toEnvelope().meta).toEqual({
      spaceId: 'app',
      signature: { storageHash: APP_DELETED },
      targetHash: APP_B,
      change: ['migrate', 'reconcile'],
      missingMigrations: [],
    });
  });

  it('explains the refusal from the ledger of the refused space', async () => {
    const readLedger = vi.fn(async (spaceId: string) => [
      {
        space: spaceId,
        migrationName: '20260101T0000_initial',
        migrationHash: 'sha256:20260101T0000_initial',
        from: null,
        to: APP_A,
        appliedAt: new Date(0),
        operationCount: 1,
      },
    ]);

    const result = await planned({
      extensions: [],
      signatures: new Map([['app', signatureAt(APP_DELETED)]]),
      readLedger,
    });

    expect(readLedger).toHaveBeenCalledWith('app');
    expect(result.ok ? undefined : result.failure.toEnvelope().meta).toEqual({
      spaceId: 'app',
      signature: { storageHash: APP_DELETED },
      targetHash: APP_B,
      change: ['migrate', 'reconcile'],
      lastGraphHash: APP_A,
      missingMigrations: [],
    });
  });

  it('refuses without the history when the ledger cannot be read', async () => {
    const result = await planned({
      extensions: [],
      signatures: new Map([['app', signatureAt(APP_DELETED)]]),
      readLedger: async () => {
        throw new Error('permission denied for table _prisma_ledger');
      },
    });

    expect(result.ok ? undefined : result.failure.toEnvelope().meta).toEqual({
      spaceId: 'app',
      signature: { storageHash: APP_DELETED },
      targetHash: APP_B,
      change: ['migrate', 'reconcile'],
    });
  });

  function ledgerRow(space: string, migrationName: string, to: string): LedgerEntryRecord {
    return {
      space,
      migrationName,
      migrationHash: `sha256:old-${migrationName}`,
      from: null,
      to,
      appliedAt: new Date(0),
      operationCount: 1,
    };
  }

  function commandsOf(result: Awaited<ReturnType<typeof planned>>) {
    return result.ok
      ? undefined
      : result.failure.toEnvelope().nextActions.map((action) => action.command);
  }

  const appSignedByEarlierRelease = [
    ledgerRow('app', '20260101T0000_initial', APP_OLD_A),
    ledgerRow('app', '20260102T0000_second', APP_OLD_B),
  ];
  const extensionSignedByEarlierRelease = [
    ledgerRow('pgvector', '20260101T0000_ext_initial', EXT_OLD_MIDDLE),
    ledgerRow('pgvector', '20260102T0000_ext_second', EXT_OLD_HEAD),
  ];
  const extensionInstalledByEarlierRelease = [
    ledgerRow('pgvector', '20260101T0000_ext_initial', EXT_OLD_HEAD),
  ];
  const RECONCILE = [`{bin} db update --to ${APP_B} --dry-run`, `{bin} db update --to ${APP_B}`];

  function pointsToTheUpgradeGuide(result: Awaited<ReturnType<typeof planned>>) {
    const actions = result.ok ? undefined : result.failure.toEnvelope().nextActions;
    return (
      actions !== undefined &&
      actions.length > 0 &&
      actions.every(
        (action) => action.kind === 'user-choice' && !action.label.includes('db sign'),
      ) &&
      actions[0]?.label.includes('8.0.0-rc.28-to-8.0.0-rc.29') === true &&
      actions[1]?.label.includes('8.0.0-rc.25-to-8.0.0-rc.26') === true
    );
  }

  it('points to the upgrade instructions, with no command, when the ledger shows an earlier release applied every migration', async () => {
    const result = await planned({
      extensions: [],
      signatures: new Map([['app', signatureAt(APP_OLD_B)]]),
      readLedger: async () => appSignedByEarlierRelease,
    });

    expect(pointsToTheUpgradeGuide(result)).toBe(true);
  });

  it('points there whatever state the extension spaces are in, since the instructions cover them', async () => {
    const result = await planned({
      extensions: [pgvectorTwoMigrations],
      signatures: new Map([
        ['app', signatureAt(APP_OLD_B)],
        ['pgvector', signatureAt(EXT_MIDDLE)],
      ]),
      readLedger: async (spaceId) => (spaceId === 'app' ? appSignedByEarlierRelease : []),
    });

    expect(pointsToTheUpgradeGuide(result)).toBe(true);
  });

  it.each([
    ['two migrations put it at its head', pgvectorTwoMigrations, extensionSignedByEarlierRelease],
    ['the one migration it ships was applied', pgvector, extensionInstalledByEarlierRelease],
    [
      'only its later contract got a new hash',
      pgvectorTwoMigrations,
      [
        ledgerRow('pgvector', '20260101T0000_ext_initial', EXT_MIDDLE),
        ledgerRow('pgvector', '20260102T0000_ext_second', EXT_OLD_HEAD),
      ],
    ],
    [
      'its ledger puts it behind its head',
      pgvectorThreeMigrations,
      [
        ledgerRow('pgvector', '20260101T0000_ext_initial', EXT_OLD_MIDDLE),
        ledgerRow('pgvector', '20260102T0000_ext_second', EXT_OLD_LATER),
      ],
    ],
  ] as const)(
    'points an extension space an earlier release migrated to the upgrade instructions when %s',
    async (_, extension, extensionLedger) => {
      const result = await planned({
        extensions: [extension],
        signatures: new Map([
          ['app', signatureAt(APP_A)],
          ['pgvector', signatureAt(extensionLedger.at(-1)?.to ?? EXT_OLD_HEAD)],
        ]),
        appTargetHash: APP_A,
        readLedger: async (spaceId) => (spaceId === 'pgvector' ? extensionLedger : []),
      });

      expect(pointsToTheUpgradeGuide(result)).toBe(true);
    },
  );

  it('gives the recovery of a database off its graph when the application ledger records one migration', async () => {
    const result = await planned({
      extensions: [],
      signatures: new Map([['app', signatureAt(APP_OLD_A)]]),
      readLedger: async () => appSignedByEarlierRelease.slice(0, 1),
    });

    expect(commandsOf(result)).toEqual(RECONCILE);
  });

  it('gives the recovery the change policy of the refused space permits', async () => {
    const result = await planEverySpace({
      aggregate: { targetId: 'postgres', app, extensions: [] },
      signatures: new Map([['app', signatureAt(APP_DELETED)]]),
      appTarget: { hash: APP_B, invariants: undefined, refName: undefined },
      storageNameOf: (operation) => operation.id,
      accessChangesOf: () => [],
      migrationsDir: '/work/app/migrations',
      invocation,
      readLedger: async () => [],
      change: ['migrate'],
      declaredChange: ['migrate'],
    });

    expect(result.ok ? undefined : result.failure.toEnvelope()).toMatchObject({
      nextActions: [{ kind: 'user-choice' }],
      meta: { change: ['migrate'] },
    });
  });
});
