import type { Contract } from '@internal/contract/types';
import { CliStructuredError } from '@internal/errors/control';
import type { AggregateContractSpace } from '@internal/migration-tools/aggregate-loading';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { MigrationToolsError } from '@internal/migration-tools/errors';
import { reconstructGraph } from '@internal/migration-tools/migration-graph';
import type { OnDiskMigrationPackage } from '@internal/migration-tools/migration-reading';
import type { Refs } from '@internal/migration-tools/refs';
import { createAggregateContractSpace } from '@internal/migration-tools/test';
import { applicationDomainOf } from '@repo/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertFromIsGraphNode,
  looksLikeFullHash,
  type ResolveFromForPlanInput,
  type ResolveToForPlanInput,
  resolveDefaultOriginHash,
  resolveFromForPlan,
  resolveToForPlan,
} from '../../src/control-api/operations/plan-resolution';
import type { ContractIR } from '../../src/control-api/operations/ref-advancement';
import { chooseAction, runCommandAction } from '../../src/utils/next-actions';
import { adviceText } from '../helpers/advice';

const E = EMPTY_CONTRACT_HASH;
const HASH_A = `${'a'.repeat(64)}`;
const HASH_B = `${'b'.repeat(64)}`;
const HASH_ORPHAN = `${'d'.repeat(64)}`;

const NO_CONNECTION = {
  cwd: '/work',
  configPath: undefined,
  dbGiven: false,
  configLacksConnection: true,
};

let migrationCounter = 0;

function makePkg(from: string, to: string, dirName: string): OnDiskMigrationPackage {
  migrationCounter += 1;
  return {
    dirName,
    dirPath: `/migrations/app/${dirName}`,
    metadata: {
      from: from === E ? null : from,
      to,
      migrationHash: `mig-${migrationCounter.toString().padStart(64, '0')}`,
      createdAt: `2026-03-01T09:00:00.${migrationCounter.toString().padStart(3, '0')}Z`,
      providedInvariants: [],
    },
    ops: [],
  };
}

function sampleContractIR(storageHash: string): ContractIR {
  return {
    contract: {
      formatVersion: 1,
      targetFamily: 'sql',
      target: 'postgres',
      profileHash: `${'p'.repeat(64)}`,
      storage: { storageHash },
      domain: applicationDomainOf({ models: {} }),
      roots: {},
    },
    contractDts: 'export type Contract = unknown;\n',
  };
}

function contractAtResult(
  storageHash: string,
  opts?: { readonly provenance?: 'ref' | 'graph-node' },
): {
  hash: string;
  contract: Contract;
  contractJson: unknown;
  contractDts: string;
  provenance: 'ref' | 'graph-node';
} {
  const ir = sampleContractIR(storageHash);
  const provenance = opts?.provenance ?? 'ref';
  return {
    hash: storageHash,
    contract: ir.contract as Contract,
    contractJson: ir.contract,
    contractDts: ir.contractDts,
    provenance,
  };
}

function makeSpace(
  packages: readonly OnDiskMigrationPackage[],
  refs: Refs = {},
  contractAtImpl?: ReturnType<typeof vi.fn>,
) {
  const space = createAggregateContractSpace({
    spaceId: 'app',
    packages,
    refs,
    headRef:
      packages.length > 0
        ? { hash: packages[packages.length - 1]!.metadata.to, invariants: [] }
        : null,
    refsDir: '/project/migrations/refs',
    migrationsDir: '/project/migrations',
    resolveContract: () => ({ storage: { storageHash: HASH_B } }) as Contract,
    deserializeContract: (json) => json as Contract,
  });
  if (contractAtImpl) {
    vi.spyOn(space, 'contractAt').mockImplementation(
      contractAtImpl as AggregateContractSpace['contractAt'],
    );
  }
  return space;
}

const MIGRATION_DIR_RESOLUTION = { cwd: '/project', spaceMigrationsDir: '/project/migrations/app' };

function baseInput(
  overrides: Partial<ResolveFromForPlanInput> & Pick<ResolveFromForPlanInput, 'space'>,
): ResolveFromForPlanInput {
  return {
    optionsFrom: undefined,
    migrationDirResolution: MIGRATION_DIR_RESOLUTION,
    ...overrides,
  };
}

function expectRefuse(
  error: CliStructuredError,
  migrationCode: string,
  adviceFragment: string,
): void {
  expect(error.code).toBe(migrationCode);
  expect(adviceText(error)).toContain(adviceFragment);
}

describe('resolveFromForPlan', () => {
  beforeEach(() => {
    migrationCounter = 0;
  });

  it('returns greenfield when db ref is absent and --from is omitted', async () => {
    const space = makeSpace([]);
    const result = await resolveFromForPlan(baseInput({ space }));

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({
        kind: 'greenfield',
        fromHash: null,
        fromContract: null,
        defaulted: true,
      });
    }
  });

  it('refuses plan-origin-unknown when db ref is absent, --from is omitted, and migrations exist', async () => {
    const bundles = [makePkg(E, HASH_A, 'm1'), makePkg(HASH_A, HASH_B, 'm2')];
    const space = makeSpace(bundles, { staging: { hash: HASH_B, invariants: [] } });
    const result = await resolveFromForPlan(baseInput({ space }));

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expectRefuse(result.failure, 'MIGRATION.PLAN_ORIGIN_UNKNOWN', '--from @empty');
      expect(result.failure.nextActions).toEqual([
        chooseAction(
          "Point the db ref at the contract your database is at with `{bin} migration ref set db <contract>`, replacing <contract> with a contract `{bin} migration list` shows (`{bin} migration status` shows the contract the database's signature names), then plan again",
        ),
        runCommandAction('Or plan from staging', '{bin} migration plan --from staging'),
        runCommandAction(
          'Or plan from an empty database deliberately',
          '{bin} migration plan --from @empty',
        ),
        runCommandAction(
          'Or, on a database whose migration history does not need to be kept, bring the database and the db ref to the emitted contract; this writes no migration, so to write one afterwards, pass --from the migration that it follows',
          '{bin} db update --advance-ref db',
        ),
      ]);
      expect(result.failure.meta).not.toHaveProperty('graphTipHash');
    }
  });

  it('suggests the end of the history as the origin when no ref reaches the graph', async () => {
    const bundles = [makePkg(E, HASH_A, 'm1')];
    const space = makeSpace(bundles);
    const result = await resolveFromForPlan(baseInput({ space }));

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expectRefuse(result.failure, 'MIGRATION.PLAN_ORIGIN_UNKNOWN', `--from ${HASH_A}`);
      expect(result.failure.nextActions).toEqual([
        chooseAction(
          'Point the db ref at the contract your database is at with `{bin} migration ref set db <contract>`, replacing <contract> with `aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`, then plan again',
        ),
        chooseAction(
          'Or plan from an explicit origin with `{bin} migration plan --from aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`. No `db` ref and no --from say where the plan starts.',
        ),
        runCommandAction(
          'Or plan from an empty database deliberately',
          '{bin} migration plan --from @empty',
        ),
        runCommandAction(
          'Or, on a database whose migration history does not need to be kept, bring the database and the db ref to the emitted contract; this writes no migration, so to write one afterwards, pass --from the migration that it follows',
          '{bin} db update --advance-ref db',
        ),
      ]);
    }
  });

  it('refuses plan-origin-unknown on a forked graph with no db ref', async () => {
    const bundles = [makePkg(E, HASH_A, 'a'), makePkg(E, HASH_B, 'b')];
    const space = makeSpace(bundles);
    const result = await resolveFromForPlan(baseInput({ space }));

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expectRefuse(result.failure, 'MIGRATION.PLAN_ORIGIN_UNKNOWN', '--from @empty');
    }
  });

  it('returns greenfield for --from @empty over a non-empty graph with no db ref', async () => {
    const bundles = [makePkg(E, HASH_A, 'm1')];
    const space = makeSpace(bundles);
    const result = await resolveFromForPlan(baseInput({ space, optionsFrom: '@empty' }));

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({
        kind: 'greenfield',
        fromHash: null,
        fromContract: null,
        defaulted: false,
      });
    }
  });

  it('returns greenfield for --from @empty even when a db ref exists', async () => {
    const bundles = [makePkg(E, HASH_A, 'm1')];
    const space = makeSpace(bundles, { db: { hash: HASH_A, invariants: [] } });
    const result = await resolveFromForPlan(baseInput({ space, optionsFrom: '@empty' }));

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({
        kind: 'greenfield',
        fromHash: null,
        fromContract: null,
        defaulted: false,
      });
    }
  });

  it('returns auto-baseline when graph is empty and the db ref resolves through the store', async () => {
    const space = makeSpace(
      [],
      { db: { hash: HASH_ORPHAN, invariants: [] } },
      vi.fn().mockResolvedValue(contractAtResult(HASH_ORPHAN)),
    );
    const result = await resolveFromForPlan(baseInput({ space }));

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.kind).toBe('auto-baseline');
      if (result.value.kind === 'auto-baseline') {
        expect(result.value.fromHash).toBe(HASH_ORPHAN);
      }
    }
    expect(space.contractAt).toHaveBeenCalledWith(HASH_ORPHAN, { refName: 'db' });
  });

  it('returns auto-baseline for explicit ref name on an empty graph', async () => {
    const space = makeSpace(
      [],
      { staging: { hash: HASH_ORPHAN, invariants: [] } },
      vi.fn().mockResolvedValue(contractAtResult(HASH_ORPHAN)),
    );
    const result = await resolveFromForPlan(baseInput({ space, optionsFrom: 'staging' }));

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.kind).toBe('auto-baseline');
    }
  });

  it('returns ref-provenance for db ref at graph tip', async () => {
    const bundles = [makePkg(E, HASH_A, 'm1'), makePkg(HASH_A, HASH_B, 'm2')];
    const space = makeSpace(
      bundles,
      { db: { hash: HASH_B, invariants: [] } },
      vi.fn().mockResolvedValue(contractAtResult(HASH_B)),
    );
    const result = await resolveFromForPlan(baseInput({ space }));

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toMatchObject({ kind: 'ref', fromHash: HASH_B });
    }
  });

  it('flags a default db ref that already has outgoing edges', async () => {
    const bundles = [makePkg(E, HASH_A, 'm1'), makePkg(HASH_A, HASH_B, 'm2')];
    const space = makeSpace(
      bundles,
      { db: { hash: HASH_A, invariants: [] } },
      vi.fn().mockResolvedValue(contractAtResult(HASH_A)),
    );
    const result = await resolveFromForPlan(baseInput({ space }));

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toMatchObject({
        kind: 'ref',
        fromHash: HASH_A,
        defaultOriginForks: { refName: 'db', refHash: HASH_A, outgoingTo: [HASH_B] },
      });
    }
  });

  it('does not flag a default db ref sitting on a fork tip', async () => {
    const bundles = [makePkg(E, HASH_A, 'a'), makePkg(E, HASH_B, 'b')];
    const space = makeSpace(
      bundles,
      { db: { hash: HASH_A, invariants: [] } },
      vi.fn().mockResolvedValue(contractAtResult(HASH_A)),
    );
    const result = await resolveFromForPlan(baseInput({ space }));

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({
        kind: 'ref',
        fromHash: HASH_A,
        fromContract: expect.anything(),
      });
    }
  });

  it('resolves an explicit ref on a forked graph to its node', async () => {
    const bundles = [makePkg(E, HASH_A, 'a'), makePkg(E, HASH_B, 'b')];
    const space = makeSpace(
      bundles,
      { topic: { hash: HASH_A, invariants: [] } },
      vi.fn().mockResolvedValue(contractAtResult(HASH_A)),
    );
    const result = await resolveFromForPlan(baseInput({ space, optionsFrom: 'topic' }));

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toMatchObject({ kind: 'ref', fromHash: HASH_A });
    }
  });

  it('refuses a full hash outside a forked graph, offering the ref in it', async () => {
    const bundles = [makePkg(E, HASH_A, 'a'), makePkg(E, HASH_B, 'b')];
    const space = makeSpace(bundles, { topic: { hash: HASH_A, invariants: [] } });
    const result = await resolveFromForPlan(baseInput({ space, optionsFrom: HASH_ORPHAN }));

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expectRefuse(result.failure, 'MIGRATION.HASH_NOT_IN_GRAPH', '--from topic');
    }
  });

  it('refuses a db ref whose contract is not a graph node, planning to it from the end of the graph', async () => {
    const bundles = [makePkg(E, HASH_A, 'm1'), makePkg(HASH_A, HASH_B, 'm2')];
    const space = makeSpace(
      bundles,
      {
        db: { hash: HASH_ORPHAN, invariants: [] },
        staging: { hash: HASH_B, invariants: [] },
      },
      vi.fn().mockResolvedValue(contractAtResult(HASH_ORPHAN)),
    );
    const result = await resolveFromForPlan(baseInput({ space }));

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expectRefuse(result.failure, 'MIGRATION.HASH_NOT_IN_GRAPH', '--from m2');
      expect(result.failure.message).toBe(
        `The \`db\` ref points at contract \`${HASH_ORPHAN}\`, which is not present in your migration graph`,
      );
      expect(adviceText(result.failure)).not.toContain('--from staging');
    }
  });

  it('refuses an explicit ref whose contract is not a graph node, planning to that ref', async () => {
    const bundles = [makePkg(E, HASH_A, 'm1')];
    const space = makeSpace(
      bundles,
      { staging: { hash: HASH_ORPHAN, invariants: [] } },
      vi.fn().mockResolvedValue(contractAtResult(HASH_ORPHAN)),
    );
    const result = await resolveFromForPlan(baseInput({ space, optionsFrom: 'staging' }));

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expectRefuse(
        result.failure,
        'MIGRATION.HASH_NOT_IN_GRAPH',
        '{bin} migration plan --from m1 --to staging --name=staging',
      );
      expect(result.failure.nextActions).toEqual([
        runCommandAction(
          'Plan a migration from the end of your migration graph to the contract the staging ref points at, which adds that contract to the graph',
          '{bin} migration plan --from m1 --to staging --name=staging',
        ),
        runCommandAction('Then run the command again', '{bin} migration plan --from staging'),
      ]);
      expect(adviceText(result.failure)).not.toContain('ref set');
    }
  });

  it('refuses an explicit full hash not in a non-empty graph', async () => {
    const bundles = [makePkg(E, HASH_A, 'm1')];
    const space = makeSpace(bundles, { tip: { hash: HASH_A, invariants: [] } });
    const result = await resolveFromForPlan(baseInput({ space, optionsFrom: HASH_ORPHAN }));

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expectRefuse(result.failure, 'MIGRATION.HASH_NOT_IN_GRAPH', '--from tip');
    }
    expect(looksLikeFullHash(HASH_ORPHAN)).toBe(true);
  });

  it('refuses snapshot-missing for explicit full hash not in graph on empty graph', async () => {
    const space = makeSpace([]);
    const result = await resolveFromForPlan(baseInput({ space, optionsFrom: HASH_ORPHAN }));

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expectRefuse(result.failure, 'MIGRATION.SNAPSHOT_MISSING', 'Pass --from a ref name');
      expect(result.failure.why).toContain(HASH_ORPHAN);
      expect(result.failure.meta).toEqual({ storageHash: HASH_ORPHAN });
    }
  });

  it('returns graph-node for explicit full hash that is a graph node', async () => {
    const bundles = [makePkg(E, HASH_A, 'm1')];
    const contractAt = vi
      .fn()
      .mockResolvedValue(contractAtResult(HASH_A, { provenance: 'graph-node' }));
    const space = makeSpace(bundles, {}, contractAt);
    const result = await resolveFromForPlan(baseInput({ space, optionsFrom: HASH_A }));

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toMatchObject({
        kind: 'graph-node',
        fromHash: HASH_A,
      });
    }
    expect(contractAt).toHaveBeenCalledWith(HASH_A, undefined);
  });

  it('refuses ref-not-resolvable for db ref whose pointer is absent and hash is not a graph node', async () => {
    const space = makeSpace(
      [],
      { db: { hash: HASH_ORPHAN, invariants: [] } },
      vi.fn().mockRejectedValue(
        new MigrationToolsError('MIGRATION.REF_NOT_RESOLVABLE', `Ref "db" is not resolvable`, {
          why: 'Ref "db" has no pointer file, and the hash being resolved is not a node in the migration graph either.',
          nextActions: [
            chooseAction(
              'Create the ref with "{bin} migration ref set db <hash>" (or advance it via "{bin} db update --advance-ref db"), or pass a hash that is a node in the migration graph.',
            ),
          ],
          meta: { ref: { name: 'db' } },
        }),
      ),
    );
    const result = await resolveFromForPlan(baseInput({ space }));

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expectRefuse(result.failure, 'MIGRATION.SNAPSHOT_MISSING', 'db update --advance-ref db');
      expect(result.failure.meta).toEqual({ ref: { name: 'db' } });
      expect(result.failure.nextActions).toEqual([
        runCommandAction(
          'If a migration on disk ends at the contract that the ref "db" should name, create the ref',
          '{bin} migration ref set db <hash>',
        ),
        chooseAction('Or pass a hash that is a node in the migration graph'),
        runCommandAction(
          'Or, on a database whose migration history does not need to be kept, bring the database and the ref "db" to the emitted contract; this changes the database and writes no migration, so when there are migrations on disk, pass --from the migration that the next one follows',
          '{bin} db update --advance-ref db',
        ),
      ]);
    }
  });

  it.each([
    {
      side: '--from',
      run: (space: ResolveToForPlanInput['space']) =>
        resolveFromForPlan(baseInput({ space, invocation: NO_CONNECTION })),
    },
    {
      side: '--to',
      run: (space: ResolveToForPlanInput['space']) =>
        resolveToForPlan('db', baseToInput({ space, invocation: NO_CONNECTION })),
    },
  ])(
    'names the database in the db update that advances an unresolvable db ref on $side, when db.connection in the config has no value',
    async ({ run }) => {
      const space = makeSpace(
        [makePkg(E, HASH_A, 'm1')],
        { db: { hash: HASH_ORPHAN, invariants: [] } },
        vi.fn().mockRejectedValue(
          new MigrationToolsError('MIGRATION.REF_NOT_RESOLVABLE', `Ref "db" is not resolvable`, {
            why: 'Ref "db" has no pointer file.',
            nextActions: [chooseAction('Create the ref.')],
            meta: { ref: { name: 'db' } },
          }),
        ),
      );
      const result = await run(space);

      expect(result.ok ? undefined : result.failure.nextActions?.[2]).toEqual({
        kind: 'run-command',
        label:
          'Or, on a database whose migration history does not need to be kept, bring the database and the ref "db" to the emitted contract; this changes the database and writes no migration, so when there are migrations on disk, pass --from the migration that the next one follows',
        command: '{bin} db update --advance-ref db --db <url>',
      });
    },
  );

  it('falls back to graph-node bundle source when the db ref pointer is absent but the hash is a graph node', async () => {
    const bundles = [makePkg(E, HASH_A, 'm1')];
    const space = makeSpace(
      bundles,
      { db: { hash: HASH_A, invariants: [] } },
      vi.fn().mockResolvedValue(contractAtResult(HASH_A, { provenance: 'graph-node' })),
    );
    const result = await resolveFromForPlan(baseInput({ space }));

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toMatchObject({
        kind: 'graph-node',
        fromHash: HASH_A,
      });
    }
  });

  it('returns graph-node for explicit ref when the pointer is absent but hash is a graph node', async () => {
    const bundles = [makePkg(E, HASH_A, 'm1')];
    const space = makeSpace(
      bundles,
      { staging: { hash: HASH_A, invariants: [] } },
      vi.fn().mockResolvedValue(contractAtResult(HASH_A, { provenance: 'graph-node' })),
    );
    const result = await resolveFromForPlan(baseInput({ space, optionsFrom: 'staging' }));

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toMatchObject({
        kind: 'graph-node',
        fromHash: HASH_A,
      });
    }
    expect(space.contractAt).toHaveBeenCalledWith(HASH_A, { refName: 'staging' });
  });

  it('refuses ref-not-resolvable for an explicit ref whose pointer is absent and hash is not a graph node', async () => {
    const space = makeSpace(
      [],
      { staging: { hash: HASH_ORPHAN, invariants: [] } },
      vi.fn().mockRejectedValue(
        new MigrationToolsError('MIGRATION.REF_NOT_RESOLVABLE', `Ref "staging" is not resolvable`, {
          why: 'Ref "staging" has no pointer file, and the hash being resolved is not a node in the migration graph either.',
          nextActions: [
            chooseAction(
              'Create the ref with "{bin} migration ref set staging <hash>" (or advance it via "{bin} db update --advance-ref staging"), or pass a hash that is a node in the migration graph.',
            ),
          ],
          meta: { ref: { name: 'staging' } },
        }),
      ),
    );
    const result = await resolveFromForPlan(baseInput({ space, optionsFrom: 'staging' }));

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expectRefuse(result.failure, 'MIGRATION.SNAPSHOT_MISSING', 'advance-ref staging');
      expect(result.failure.meta).toEqual({ ref: { name: 'staging' } });
    }
  });

  it('surfaces contract validation failure for a bad store contract shape', async () => {
    const space = makeSpace(
      [],
      { db: { hash: HASH_A, invariants: [] } },
      vi.fn().mockRejectedValue(
        new MigrationToolsError(
          'MIGRATION.CONTRACT_DESERIALIZATION_FAILED',
          'Contract failed to deserialize',
          {
            why: `Contract at "/project/migrations/snapshots/${'a'.repeat(64)}/contract.json" failed to deserialize: unsupported legacy shape`,
            nextActions: [chooseAction('Re-emit.')],
            meta: {
              filePath: `/project/migrations/snapshots/${'a'.repeat(64)}/contract.json`,
              message: 'unsupported legacy shape',
            },
          },
        ),
      ),
    );
    const result = await resolveFromForPlan(baseInput({ space }));

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(String(result.failure.why)).toContain('deserialize');
    }
  });

  it('advises upgrading or restoring a predecessor snapshot that is not valid JSON, never emitting the contract', async () => {
    const snapshotPath = `/project/migrations/snapshots/${HASH_A}/contract.json`;
    const space = makeSpace(
      [makePkg(E, HASH_A, '001_init'), makePkg(HASH_A, HASH_B, '002_next')],
      {},
      vi.fn().mockRejectedValue(
        new MigrationToolsError('MIGRATION.INVALID_JSON', 'Invalid JSON', {
          why: `Failed to parse ${snapshotPath}`,
          nextActions: [chooseAction('Fix the JSON.')],
          meta: { filePath: snapshotPath, parseError: 'Unexpected token' },
        }),
      ),
    );
    const result = await resolveFromForPlan(baseInput({ space, optionsFrom: HASH_A }));

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure.why).toBe(
        `Predecessor contract at ${snapshotPath} failed to deserialize: Unexpected token`,
      );
      expect(result.failure.nextActions).toEqual([
        {
          kind: 'user-choice',
          label: 'If the file was edited by hand, restore it from version control',
        },
        {
          kind: 'open-url',
          label:
            'If an earlier release wrote this snapshot, follow the app upgrade instructions of each release since, which rewrite the contract and its migration snapshots',
          url: 'https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading/app',
        },
      ]);
    }
  });

  it('advises deleting a predecessor snapshot at the emitted contract and writing it again with db migrate', async () => {
    const snapshotPath = `/project/migrations/snapshots/${HASH_A}/contract.json`;
    const space = makeSpace(
      [makePkg(E, HASH_A, '001_init')],
      { db: { hash: HASH_A, invariants: [] } },
      vi.fn().mockRejectedValue(
        new MigrationToolsError(
          'MIGRATION.CONTRACT_DESERIALIZATION_FAILED',
          'Contract failed to deserialize',
          {
            why: 'zzz must be removed',
            nextActions: [chooseAction('Re-emit.')],
            meta: { filePath: snapshotPath, message: 'zzz must be removed' },
          },
        ),
      ),
    );
    const result = await resolveFromForPlan(baseInput({ space }));

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure.nextActions).toEqual([
        {
          kind: 'user-choice',
          label: 'If the file was edited by hand, restore it from version control',
        },
        {
          kind: 'open-url',
          label:
            'If an earlier release wrote this snapshot, follow the app upgrade instructions of each release since, which rewrite the contract and its migration snapshots',
          url: 'https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading/app',
        },
        {
          kind: 'run-command',
          label: expect.stringMatching(
            new RegExp(
              `^Or delete .*/snapshots/${HASH_A} and run this command, which applies any pending migrations to the configured database, then moves the db ref to contract\\.json and writes the snapshot again from it$`,
            ),
          ),
          command: '{bin} db migrate --advance-ref db',
        },
      ]);
    }
  });

  it('surfaces INVALID_REF_FILE when the ref pointer file is malformed', async () => {
    const space = makeSpace(
      [],
      { db: { hash: HASH_A, invariants: [] } },
      vi.fn().mockRejectedValue(
        new MigrationToolsError('MIGRATION.INVALID_REF_FILE', 'Invalid ref file', {
          why: 'Failed to parse as JSON',
          nextActions: [chooseAction('Fix the malformed ref pointer file.')],
        }),
      ),
    );
    const result = await resolveFromForPlan(baseInput({ space }));

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure.code).toBe('MIGRATION.INVALID_REF_FILE');
    }
  });

  it('treats explicit --from db identically to implicit default', async () => {
    const space = makeSpace(
      [],
      { db: { hash: HASH_ORPHAN, invariants: [] } },
      vi.fn().mockResolvedValue(contractAtResult(HASH_ORPHAN)),
    );
    const implicit = await resolveFromForPlan(baseInput({ space }));
    const explicit = await resolveFromForPlan(baseInput({ space, optionsFrom: 'db' }));

    expect(implicit.ok).toBe(true);
    expect(explicit.ok).toBe(true);
    if (implicit.ok && explicit.ok) {
      expect(implicit.value.kind).toBe(explicit.value.kind);
    }
  });
});

function baseToInput(
  overrides: Partial<ResolveToForPlanInput> & Pick<ResolveToForPlanInput, 'space'>,
): ResolveToForPlanInput {
  return { migrationDirResolution: MIGRATION_DIR_RESOLUTION, ...overrides };
}

describe('resolveToForPlan', () => {
  beforeEach(() => {
    migrationCounter = 0;
  });

  it('resolves a ref name to its materialized contract through the snapshot store', async () => {
    const bundles = [makePkg(E, HASH_A, 'm1'), makePkg(HASH_A, HASH_B, 'm2')];
    const space = makeSpace(
      bundles,
      { staging: { hash: HASH_A, invariants: [] } },
      vi.fn().mockResolvedValue(contractAtResult(HASH_A)),
    );
    const result = await resolveToForPlan('staging', baseToInput({ space }));

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.hash).toBe(HASH_A);
      expect(result.value.contract).toBeDefined();
    }
  });

  it('returns the ref a ref name names, with the policies it declares', async () => {
    const bundles = [makePkg(E, HASH_A, 'm1')];
    const policies = { dataProtection: { dataLoss: 'data-loss-forbidden' } } as const;
    const space = makeSpace(
      bundles,
      { production: { hash: HASH_A, invariants: [], policies } },
      vi.fn().mockResolvedValue(contractAtResult(HASH_A)),
    );
    const result = await resolveToForPlan('production', baseToInput({ space }));

    expect(result.ok ? result.value.ref : result.failure).toEqual({
      name: 'production',
      hash: HASH_A,
      invariants: [],
      policies,
    });
  });

  it('returns no ref for a hash', async () => {
    const bundles = [makePkg(E, HASH_A, 'm1')];
    const contractAt = vi
      .fn()
      .mockResolvedValue(contractAtResult(HASH_A, { provenance: 'graph-node' }));
    const space = makeSpace(bundles, {}, contractAt);
    const result = await resolveToForPlan(HASH_A, baseToInput({ space }));

    expect(result.ok ? result.value.ref : result.failure).toBeUndefined();
  });

  it('resolves a full hash that is a graph node via the bundle destination contract artifacts', async () => {
    const bundles = [makePkg(E, HASH_A, 'm1')];
    const contractAt = vi
      .fn()
      .mockResolvedValue(contractAtResult(HASH_A, { provenance: 'graph-node' }));
    const space = makeSpace(bundles, {}, contractAt);
    const result = await resolveToForPlan(HASH_A, baseToInput({ space }));

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.hash).toBe(HASH_A);
      expect(result.value.contract).toBeDefined();
    }
    expect(contractAt).toHaveBeenCalledWith(HASH_A, undefined);
  });

  it('resolves <dir>^ to the predecessor (from) contract via the bundle artifacts', async () => {
    const bundles = [makePkg(E, HASH_A, 'm1'), makePkg(HASH_A, HASH_B, 'm2')];
    const contractAt = vi
      .fn()
      .mockResolvedValue(contractAtResult(HASH_A, { provenance: 'graph-node' }));
    const space = makeSpace(bundles, {}, contractAt);
    const result = await resolveToForPlan('m2^', baseToInput({ space }));

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.hash).toBe(HASH_A);
    }
    expect(contractAt).toHaveBeenCalledWith(HASH_A, undefined);
  });

  it('refuses @empty as a target with a wrong-grammar error pointing at --from', async () => {
    const bundles = [makePkg(E, HASH_A, 'm1')];
    const contractAt = vi.fn();
    const space = makeSpace(bundles, {}, contractAt);
    const result = await resolveToForPlan('@empty', baseToInput({ space }));

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expectRefuse(result.failure, 'MIGRATION.REF_WRONG_GRAMMAR', '--from @empty');
      expect(result.failure.message).toContain('origin');
      expect(result.failure.meta?.['input']).toBe('@empty');
    }
    expect(contractAt).not.toHaveBeenCalled();
  });

  it('refuses the empty contract by its hash as a target, as it refuses @empty', async () => {
    const contractAt = vi.fn();
    const space = makeSpace([makePkg(E, HASH_A, 'm1')], {}, contractAt);
    const result = await resolveToForPlan(E, baseToInput({ space }));

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expectRefuse(result.failure, 'MIGRATION.REF_WRONG_GRAMMAR', '--from @empty');
      expect(result.failure.meta?.['input']).toBe(E);
    }
    expect(contractAt).not.toHaveBeenCalled();
  });

  it('refuses @empty as a target on an empty graph too', async () => {
    const space = makeSpace([]);
    const result = await resolveToForPlan('@empty', baseToInput({ space }));

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expectRefuse(result.failure, 'MIGRATION.REF_WRONG_GRAMMAR', '--from @empty');
    }
  });

  it('maps a not-found reference to a structured error', async () => {
    const bundles = [makePkg(E, HASH_A, 'm1')];
    const space = makeSpace(bundles);
    const result = await resolveToForPlan('does-not-exist', baseToInput({ space }));

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure.meta?.['input']).toBe('does-not-exist');
    }
  });
});

describe('resolveDefaultOriginHash', () => {
  function originOf(space: AggregateContractSpace) {
    const result = resolveDefaultOriginHash(space);
    expect(result.ok).toBe(true);
    return result.ok ? result.value : undefined;
  }

  it('is greenfield on an empty graph with no db ref', () => {
    expect(originOf(makeSpace([]))).toEqual({ kind: 'greenfield', fromHash: null });
  });

  it('reports a db ref that needs a baseline on an empty graph', () => {
    const space = makeSpace([], { db: { hash: HASH_A, invariants: [] } });
    expect(originOf(space)).toEqual({
      kind: 'ref-needs-baseline',
      refName: 'db',
      fromHash: HASH_A,
    });
  });

  it('returns the db ref hash when it is a graph node', () => {
    const space = makeSpace([makePkg(E, HASH_A, 'a'), makePkg(E, HASH_B, 'b')], {
      db: { hash: HASH_B, invariants: [] },
    });
    expect(originOf(space)).toEqual({ kind: 'ref', refName: 'db', fromHash: HASH_B });
  });

  it('refuses plan-origin-unknown with migrations and no db ref', () => {
    const result = resolveDefaultOriginHash(makeSpace([makePkg(E, HASH_A, 'a')]));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure.code).toBe('MIGRATION.PLAN_ORIGIN_UNKNOWN');
    }
  });

  it('refuses a db ref that is not a graph node, naming the ref', () => {
    const space = makeSpace([makePkg(E, HASH_A, 'a')], {
      db: { hash: HASH_ORPHAN, invariants: [] },
    });
    const result = resolveDefaultOriginHash(space);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expectRefuse(result.failure, 'MIGRATION.HASH_NOT_IN_GRAPH', '--from a');
      expect(result.failure.meta).toMatchObject({
        ref: { name: 'db' },
        historyEndDirectories: ['a'],
      });
    }
  });
});

describe('origin refusals under --config', () => {
  const CONFIG = 'apps/api/prisma.config.ts';
  const invocation = { cwd: '/work', configPath: CONFIG, dbGiven: false };
  const commandsOf = (error: CliStructuredError) =>
    (error.nextActions ?? []).flatMap((action) =>
      action.kind === 'run-command' && action.command !== undefined ? [action.command] : [],
    );

  beforeEach(() => {
    migrationCounter = 0;
  });

  it('print every command with the --config migration plan and migration new were given', async () => {
    const staging = { staging: { hash: HASH_A, invariants: [] } };
    const orphanDb = { db: { hash: HASH_ORPHAN, invariants: [] }, ...staging };
    const failures = [
      await resolveFromForPlan({
        migrationDirResolution: MIGRATION_DIR_RESOLUTION,
        space: makeSpace([makePkg(E, HASH_A, 'm1')], staging),
        invocation,
      }),
      await resolveFromForPlan({
        migrationDirResolution: MIGRATION_DIR_RESOLUTION,
        space: makeSpace([makePkg(E, HASH_A, 'm1')], staging),
        optionsFrom: HASH_ORPHAN,
        invocation,
      }),
      await resolveFromForPlan({
        migrationDirResolution: MIGRATION_DIR_RESOLUTION,
        space: makeSpace(
          [makePkg(E, HASH_A, 'm1')],
          orphanDb,
          vi.fn().mockResolvedValue(contractAtResult(HASH_ORPHAN)),
        ),
        invocation,
      }),
      resolveDefaultOriginHash(makeSpace([makePkg(E, HASH_A, 'm1')], staging), invocation),
      resolveDefaultOriginHash(makeSpace([makePkg(E, HASH_A, 'm1')], orphanDb), invocation),
    ].map((result) => (result.ok ? undefined : result.failure));

    expect(failures.map((failure) => failure?.code)).toEqual([
      'MIGRATION.PLAN_ORIGIN_UNKNOWN',
      'MIGRATION.HASH_NOT_IN_GRAPH',
      'MIGRATION.HASH_NOT_IN_GRAPH',
      'MIGRATION.PLAN_ORIGIN_UNKNOWN',
      'MIGRATION.HASH_NOT_IN_GRAPH',
    ]);
    for (const failure of failures) {
      const commands = failure === undefined ? [] : commandsOf(failure);
      expect(commands.length).toBeGreaterThan(0);
      expect(commands.filter((command) => !command.endsWith(` --config ${CONFIG}`))).toEqual([]);
    }
  });
});

describe('assertFromIsGraphNode', () => {
  it('throws a CliStructuredError for a hash that is not a graph node', () => {
    const bundles = [makePkg(E, HASH_A, 'm1')];
    const graph = reconstructGraph(bundles);
    const refs = { tip: { hash: HASH_A, invariants: [] } };

    expect(() => assertFromIsGraphNode(HASH_ORPHAN, undefined, { graph, refs })).toThrow(
      CliStructuredError,
    );

    try {
      assertFromIsGraphNode(HASH_ORPHAN, undefined, { graph, refs });
    } catch (error) {
      if (CliStructuredError.is(error)) {
        expectRefuse(error, 'MIGRATION.HASH_NOT_IN_GRAPH', '--from tip');
      }
    }
  });
});
