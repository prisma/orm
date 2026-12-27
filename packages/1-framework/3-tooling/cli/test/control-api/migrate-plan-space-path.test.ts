import { type Contract, UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { unsatisfiedInvariants } from '@internal/migration-tools/migration-graph';
import { createAggregateContractSpace } from '@internal/migration-tools/test';
import { createSqlContract } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { planSpacePath, unsatisfiableSpaceFailure } from '../../src/control-api/operations/migrate';
import { chooseAction, editFileAction, runCommandAction } from '../../src/utils/next-actions';
import { buildGraph, entry } from '../utils/graph-helpers';

const HEAD_HASH = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

function makeContract(control: 'external' | 'observed' | 'managed'): Contract {
  const base = createSqlContract({
    target: 'postgres',
    storage: {
      namespaces: {
        [UNBOUND_NAMESPACE_ID]: {
          id: UNBOUND_NAMESPACE_ID,
          entries: { table: { user: {} } },
        },
      },
    },
  });
  return control === 'managed' ? base : { ...base, defaultControlPolicy: control };
}

function makeEmptyGraphSpace(
  spaceId: string,
  invariants: readonly string[] = [],
  control: 'external' | 'observed' | 'managed' = 'external',
) {
  const contract = makeContract(control);
  return createAggregateContractSpace({
    spaceId,
    packages: [],
    refs: {},
    headRef: { hash: HEAD_HASH, invariants: [...invariants] },
    refsDir: '/tmp/refs',
    migrationsDir: '/tmp/migrations',
    resolveContract: () => contract,
    deserializeContract: (json) => json as Contract,
  });
}

const aggregate = { targetId: 'postgres', app: { spaceId: 'app' } } as Pick<
  Parameters<typeof planSpacePath>[0]['aggregate'],
  'targetId' | 'app'
>;

describe('planSpacePath — empty-graph spaces', () => {
  it.each(['external', 'observed'] as const)(
    'an extension space whose elements are all %s, with no signature, resolves declaratively to its head ref',
    (control) => {
      const outcome = planSpacePath({
        storageNameOf: (operation) => operation.id,
        accessChangesOf: () => [],
        space: makeEmptyGraphSpace('supabase', [], control),
        aggregate,
        targetHash: HEAD_HASH,
        refInvariants: undefined,
        liveSignature: null,
      });

      expect(outcome.kind).toBe('ok');
      if (outcome.kind !== 'ok') return;
      expect(outcome.plan.plan.operations).toEqual([]);
      expect(outcome.plan.plan.origin).toBeNull();
      expect(outcome.plan.plan.destination).toEqual({ storageHash: HEAD_HASH });
      expect(outcome.plan.strategy).toBe('declared-state');
    },
  );

  it('an extension space with a stale signature advances declaratively to the new head, carrying its contract to store', () => {
    const space = makeEmptyGraphSpace('supabase');
    const outcome = planSpacePath({
      storageNameOf: (operation) => operation.id,
      accessChangesOf: () => [],
      space,
      aggregate,
      targetHash: HEAD_HASH,
      refInvariants: undefined,
      liveSignature: {
        storageHash: '01d0000000000000000000000000000000000000000000000000000000000000',
        invariants: [],
      },
    });

    expect(outcome.kind).toBe('ok');
    if (outcome.kind !== 'ok') return;
    expect(outcome.plan.plan.operations).toEqual([]);
    expect(outcome.plan.plan.destination).toEqual({ storageHash: HEAD_HASH });
    expect(outcome.plan.migrationEdges.map((edge) => edge.destinationContractJson)).toEqual([
      space.contract(),
    ]);
  });

  it('an extension space already at head stays an at-head resolution (no signature rewrite)', () => {
    const outcome = planSpacePath({
      storageNameOf: (operation) => operation.id,
      accessChangesOf: () => [],
      space: makeEmptyGraphSpace('supabase'),
      aggregate,
      targetHash: HEAD_HASH,
      refInvariants: undefined,
      liveSignature: { storageHash: HEAD_HASH, invariants: [] },
    });

    expect(outcome.kind).toBe('at-head');
  });

  it('an extension space whose head requires invariants stays unsatisfiable', () => {
    const outcome = planSpacePath({
      storageNameOf: (operation) => operation.id,
      accessChangesOf: () => [],
      space: makeEmptyGraphSpace('supabase', ['ext:install-v1']),
      aggregate,
      targetHash: HEAD_HASH,
      refInvariants: undefined,
      liveSignature: null,
    });

    expect(outcome.kind).toBe('unsatisfiable');
    if (outcome.kind !== 'unsatisfiable') return;
    expect(outcome.required).toEqual(['ext:install-v1']);
  });

  it('refuses an extension space no route of whose migrations provides its invariants with the extension advice', () => {
    const outcome = planSpacePath({
      storageNameOf: (operation) => operation.id,
      accessChangesOf: () => [],
      space: makeEmptyGraphSpace('supabase', ['ext:install-v1']),
      aggregate,
      targetHash: HEAD_HASH,
      refInvariants: undefined,
      liveSignature: null,
    });
    if (outcome.kind !== 'unsatisfiable')
      throw new Error(`expected unsatisfiable: ${outcome.kind}`);

    const failure = unsatisfiableSpaceFailure(outcome, {
      appSpace: { graph: makeEmptyGraphSpace('app').graph(), refs: {} },
      invocation: { cwd: '/project', configPath: undefined, dbGiven: true },
    });

    expect({
      code: failure.code,
      message: failure.message,
      nextActions: failure.nextActions,
      meta: failure.meta,
    }).toEqual({
      code: 'MIGRATION.NO_INVARIANT_PATH',
      message:
        'The migrations of extension space "supabase" have no path that provides every data change the extension requires',
      nextActions: [
        chooseAction(
          'Install a version of the extension whose migrations provide these data changes',
        ),
        runCommandAction(
          'List the migrations of extension space "supabase"',
          '{bin} migration list --space supabase',
        ),
        runCommandAction('Then run db migrate again', '{bin} db migrate --db <url>'),
      ],
      meta: {
        spaceId: 'supabase',
        fromHash: EMPTY_CONTRACT_HASH,
        targetHash: HEAD_HASH,
        required: ['ext:install-v1'],
        missing: ['ext:install-v1'],
        providedBy: [{ invariantId: 'ext:install-v1', migrations: [] }],
        structuralPath: [],
      },
    });
  });

  it('an extension space with a MANAGED element and no migrations is never-planned, not advanced', () => {
    // Advancing a signature without migrations is valid only when nothing in
    // the space is Prisma 8-managed. A managed element with no authored
    // graph is an authoring bug and must fail loudly.
    const outcome = planSpacePath({
      storageNameOf: (operation) => operation.id,
      accessChangesOf: () => [],
      space: makeEmptyGraphSpace('broken-extension', [], 'managed'),
      aggregate,
      targetHash: HEAD_HASH,
      refInvariants: undefined,
      liveSignature: null,
    });

    expect(outcome).toEqual({
      kind: 'never-planned',
      spaceId: 'broken-extension',
      liveSignature: null,
      targetHash: HEAD_HASH,
    });
  });

  it('the APP space with an empty graph and a pending target stays never-planned', () => {
    const outcome = planSpacePath({
      storageNameOf: (operation) => operation.id,
      accessChangesOf: () => [],
      space: makeEmptyGraphSpace('app'),
      aggregate,
      targetHash: HEAD_HASH,
      refInvariants: undefined,
      liveSignature: null,
    });

    expect(outcome).toEqual({
      kind: 'never-planned',
      spaceId: 'app',
      liveSignature: null,
      targetHash: HEAD_HASH,
    });
  });

  it('a greenfield extension space whose target is the empty sentinel stays at-head', () => {
    const contract = makeContract('external');
    const space = createAggregateContractSpace({
      spaceId: 'supabase',
      packages: [],
      refs: {},
      headRef: { hash: EMPTY_CONTRACT_HASH, invariants: [] },
      refsDir: '/tmp/refs',
      migrationsDir: '/tmp/migrations',
      resolveContract: () => contract,
      deserializeContract: (json) => json as Contract,
    });
    const outcome = planSpacePath({
      storageNameOf: (operation) => operation.id,
      accessChangesOf: () => [],
      space,
      aggregate,
      targetHash: EMPTY_CONTRACT_HASH,
      refInvariants: undefined,
      liveSignature: null,
    });

    expect(outcome.kind).toBe('at-head');
  });
});

describe('unsatisfiableSpaceFailure for the application space', () => {
  const HEAD = `sha256:${'2'.repeat(64)}`;
  const graph = buildGraph([
    { ...entry(EMPTY_CONTRACT_HASH, `sha256:${'1'.repeat(64)}`, 'side'), invariants: ['backfill'] },
    entry(EMPTY_CONTRACT_HASH, HEAD, 'init'),
  ]);
  const outcome = (refName: string | undefined) =>
    ({
      kind: 'unsatisfiable',
      spaceId: 'app',
      isAppSpace: true,
      targetHash: HEAD,
      required: ['backfill'],
      unsatisfied: unsatisfiedInvariants(graph, HEAD, HEAD, new Set(['backfill'])),
      targetSpace: { graph: () => graph },
      liveHash: HEAD,
      refName,
    }) as unknown as Parameters<typeof unsatisfiableSpaceFailure>[0];

  it('ends its fix with db migrate --to the ref when the invocation carries no rerun flags', () => {
    const failure = unsatisfiableSpaceFailure(outcome('production'), {
      appSpace: { graph, refs: {} },
      invocation: { cwd: '/project', configPath: undefined, dbGiven: false },
    });

    expect(failure.nextActions).toEqual([
      chooseAction(
        'Write a migration from `production` to itself that provides "backfill". `migration new` writes a migration that ends at the emitted contract, which is not `production`, so make `production` the emitted contract first. Change your contract source so it describes `production`.',
      ),
      runCommandAction('Then emit it', '{bin} contract emit'),
      runCommandAction(
        'Then write the migration',
        '{bin} migration new --from sha256:2222222222222222222222222222222222222222222222222222222222222222 --name backfill',
      ),
      chooseAction('Then change your contract source back.'),
      runCommandAction(
        'Then run this command again, because `db update` and `migration plan` use the emitted contract',
        '{bin} contract emit',
      ),
      editFileAction(
        'Then, in the new migration.ts, add a `dataTransform` with `invariantId` "backfill".',
      ),
      runCommandAction('Then run that migration.ts', 'node <migration directory>/migration.ts'),
      runCommandAction(
        'Then apply the migrations to the database',
        '{bin} db migrate --to production',
      ),
    ]);
  });

  it('repeats the rerun flags the invocation carries', () => {
    const failure = unsatisfiableSpaceFailure(outcome('production'), {
      appSpace: { graph, refs: {} },
      invocation: {
        cwd: '/project',
        configPath: undefined,
        dbGiven: false,
        rerunArgs: ['--to', 'production', '--permit-policy-change'],
      },
    });

    expect(failure.nextActions).toEqual([
      chooseAction(
        'Write a migration from `production` to itself that provides "backfill". `migration new` writes a migration that ends at the emitted contract, which is not `production`, so make `production` the emitted contract first. Change your contract source so it describes `production`.',
      ),
      runCommandAction('Then emit it', '{bin} contract emit'),
      runCommandAction(
        'Then write the migration',
        '{bin} migration new --from sha256:2222222222222222222222222222222222222222222222222222222222222222 --name backfill',
      ),
      chooseAction('Then change your contract source back.'),
      runCommandAction(
        'Then run this command again, because `db update` and `migration plan` use the emitted contract',
        '{bin} contract emit',
      ),
      editFileAction(
        'Then, in the new migration.ts, add a `dataTransform` with `invariantId` "backfill".',
      ),
      runCommandAction('Then run that migration.ts', 'node <migration directory>/migration.ts'),
      runCommandAction(
        'Then apply the migrations to the database',
        '{bin} db migrate --to production --permit-policy-change',
      ),
    ]);
  });
});
