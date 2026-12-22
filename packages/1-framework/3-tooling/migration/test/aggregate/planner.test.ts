import type { Contract } from '@internal/contract/types';
import type {
  ControlAdapterInstance,
  ControlFamilyInstance,
  MigrationOperationPolicy,
  MigrationPlanner,
  MigrationPlannerResult,
  MigrationPlanWithAuthoringSurface,
  ResolvedMigrationStatement,
  TargetMigrationsCapability,
} from '@internal/framework-components/control';
import { createSqlContract } from '@repo/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { createContractSpaceAggregate } from '../../src/aggregate/aggregate';
import { planMigration } from '../../src/aggregate/planner';
import type { AggregateContractSpace, ContractSpaceAggregate } from '../../src/aggregate/types';
import { EMPTY_CONTRACT_HASH } from '../../src/constants';
import type { OnDiskMigrationPackage } from '../../src/package';
import { createAttestedPackage, makeAggregateContractSpace } from '../fixtures';

const POLICY: MigrationOperationPolicy = {
  allowedOperationClasses: ['additive', 'widening'],
};

function makeSpace(args: {
  spaceId: string;
  contract?: Contract;
  headRef?: { hash: string; invariants: readonly string[] };
  packages?: readonly OnDiskMigrationPackage[];
}): AggregateContractSpace {
  return makeAggregateContractSpace({
    spaceId: args.spaceId,
    contract: args.contract ?? createSqlContract({ target: 'postgres' }),
    headRef: args.headRef ?? { hash: EMPTY_CONTRACT_HASH, invariants: [] },
    packages: args.packages ?? [],
  });
}

function makeAggregate(args: {
  app: AggregateContractSpace;
  extensions?: AggregateContractSpace[];
  targetId?: string;
}): ContractSpaceAggregate {
  return createContractSpaceAggregate({
    targetId: args.targetId ?? 'postgres',
    app: args.app,
    extensions: args.extensions ?? [],
    checkIntegrity: () => [],
  });
}

/**
 * Stub planner for `planFromDiff` paths. Configured per test to either
 * return a synthetic success plan or a failure with conflicts.
 */
function makeStubPlanner(outcome: MigrationPlannerResult): MigrationPlanner<'sql', 'postgres'> {
  return {
    plan: () => outcome,
    emptyMigration: () => {
      throw new Error('not used');
    },
  };
}

function makeStubMigrations(
  planner: MigrationPlanner<'sql', 'postgres'>,
): TargetMigrationsCapability<'sql', 'postgres', ControlFamilyInstance<'sql', unknown>> {
  return {
    createPlanner: () => planner,
    createRunner: () => {
      throw new Error('runner not used by planner');
    },
    contractToSchema: () => ({ tables: {} }),
  };
}

const STUB_ADAPTER: ControlAdapterInstance<'sql', 'postgres'> =
  // The planner only forwards `adapter` to `migrations.createPlanner`
  // and never inspects fields on it. The cast is the minimum surface that
  // satisfies the generic.
  {} as unknown as ControlAdapterInstance<'sql', 'postgres'>;

function makeSyntheticPlan(targetId: string): MigrationPlanWithAuthoringSurface {
  return {
    targetId,
    origin: null,
    destination: { storageHash: 'synth-destination' },
    operations: [{ id: 'synth.op', label: 'Synthesised op', operationClass: 'additive' }],
    renderTypeScript: () => 'export {};',
  };
}

describe('planMigration', () => {
  it('selects plan-from-diff for the app space when callerPolicy.ignoreGraphFor includes its spaceId', async () => {
    const aggregate = makeAggregate({
      app: makeSpace({ spaceId: 'app' }),
    });
    const stubPlan = makeSyntheticPlan('placeholder-target-id-from-stub');
    const planner = makeStubPlanner({
      kind: 'success',
      plan: stubPlan,
      appliedStatements: [],
      dataLoss: [],
      accessChanges: [],
      temporaryValues: [],
    });

    const result = await planMigration({
      aggregate,
      currentDBState: {
        signaturesBySpaceId: new Map(),
        schemaIntrospection: { tables: {} },
      },
      adapter: STUB_ADAPTER,
      migrations: makeStubMigrations(planner),
      frameworkComponents: [],
      callerPolicy: { ignoreGraphFor: new Set(['app']) },
      operationPolicy: POLICY,
      appSpace: { fromContract: null, statements: [] },
      storageNameOf: (operation) => operation.id,
      accessChangesOf: () => [],
    });

    expect(result.ok).toBe(true);
    const success = result.assertOk();
    expect(success.applyOrder).toEqual(['app']);
    expect(success.perSpace.get('app')?.strategy).toBe('plan-from-diff');
    // Aggregate planner overrides the family planner's targetId.
    expect(success.perSpace.get('app')?.plan.targetId).toBe('postgres');
  });

  it('hands the app space its origin contract and statements, and returns the statements the planner applied', async () => {
    const aggregate = makeAggregate({ app: makeSpace({ spaceId: 'app' }) });
    const origin = aggregate.app.contract();
    const statement = {
      kind: 'rename',
      entity: 'model',
      from: { namespaceId: 'app', model: 'Profile' },
      to: { namespaceId: 'app', model: 'User' },
    } as unknown as ResolvedMigrationStatement;
    const applied = { statement, operationIndexes: [0] };
    let received:
      | { fromContract: unknown; statements: readonly ResolvedMigrationStatement[] }
      | undefined;
    const planner: MigrationPlanner<'sql', 'postgres'> = {
      plan: (options) => {
        received = { fromContract: options.fromContract, statements: options.statements };
        return {
          kind: 'success',
          plan: makeSyntheticPlan('postgres'),
          appliedStatements: [applied],
          dataLoss: [],
          accessChanges: [],
          temporaryValues: [],
        };
      },
      emptyMigration: () => {
        throw new Error('not used');
      },
    };

    const result = await planMigration({
      aggregate,
      currentDBState: { signaturesBySpaceId: new Map(), schemaIntrospection: { tables: {} } },
      adapter: STUB_ADAPTER,
      migrations: makeStubMigrations(planner),
      frameworkComponents: [],
      callerPolicy: { ignoreGraphFor: new Set(['app']) },
      operationPolicy: POLICY,
      appSpace: { fromContract: origin, statements: [statement] },
      storageNameOf: (operation) => operation.id,
      accessChangesOf: () => [],
    });

    expect(received).toEqual({ fromContract: origin, statements: [statement] });
    expect(result.assertOk().perSpace.get('app')?.appliedStatements).toEqual([applied]);
  });

  it('rejects with policyConflict when the app space has statements but is not planned from the diff', async () => {
    const aggregate = makeAggregate({ app: makeSpace({ spaceId: 'app' }) });
    const statement = {
      kind: 'rename',
      entity: 'model',
      from: { namespaceId: 'app', model: 'Profile' },
      to: { namespaceId: 'app', model: 'User' },
    } as unknown as ResolvedMigrationStatement;
    let planned = false;
    const planner: MigrationPlanner<'sql', 'postgres'> = {
      plan: () => {
        planned = true;
        return {
          kind: 'success',
          plan: makeSyntheticPlan('postgres'),
          appliedStatements: [],
          dataLoss: [],
          accessChanges: [],
          temporaryValues: [],
        };
      },
      emptyMigration: () => {
        throw new Error('not used');
      },
    };

    const result = await planMigration({
      aggregate,
      currentDBState: { signaturesBySpaceId: new Map(), schemaIntrospection: { tables: {} } },
      adapter: STUB_ADAPTER,
      migrations: makeStubMigrations(planner),
      frameworkComponents: [],
      callerPolicy: { ignoreGraphFor: new Set() },
      operationPolicy: POLICY,
      appSpace: { fromContract: null, statements: [statement] },
      storageNameOf: (operation) => operation.id,
      accessChangesOf: () => [],
    });

    expect(result.assertNotOk()).toEqual({
      kind: 'policyConflict',
      spaceId: 'app',
      detail: expect.stringContaining('1 statement'),
    });
    expect(planned).toBe(false);
  });

  it('gives the origin contract and statements to the app space only, and none to an extension space planned from the diff', async () => {
    const aggregate = makeAggregate({
      app: makeSpace({ spaceId: 'app' }),
      extensions: [makeSpace({ spaceId: 'cipherstash' })],
    });
    const origin = aggregate.app.contract();
    const statement = {
      kind: 'rename',
      entity: 'model',
      from: { namespaceId: 'app', model: 'Profile' },
      to: { namespaceId: 'app', model: 'User' },
    } as unknown as ResolvedMigrationStatement;
    const received: { spaceId: string; fromContract: unknown; statements: unknown }[] = [];
    const planner: MigrationPlanner<'sql', 'postgres'> = {
      plan: (options) => {
        received.push({
          spaceId: options.spaceId,
          fromContract: options.fromContract,
          statements: options.statements,
        });
        return {
          kind: 'success',
          plan: makeSyntheticPlan('postgres'),
          appliedStatements: [],
          dataLoss: [],
          accessChanges: [],
          temporaryValues: [],
        };
      },
      emptyMigration: () => {
        throw new Error('not used');
      },
    };

    const result = await planMigration({
      aggregate,
      currentDBState: { signaturesBySpaceId: new Map(), schemaIntrospection: { tables: {} } },
      adapter: STUB_ADAPTER,
      migrations: makeStubMigrations(planner),
      frameworkComponents: [],
      callerPolicy: { ignoreGraphFor: new Set(['app', 'cipherstash']) },
      operationPolicy: POLICY,
      appSpace: { fromContract: origin, statements: [statement] },
      storageNameOf: (operation) => operation.id,
      accessChangesOf: () => [],
    });

    expect(result.ok).toBe(true);
    expect(received).toEqual([
      { spaceId: 'cipherstash', fromContract: null, statements: [] },
      { spaceId: 'app', fromContract: origin, statements: [statement] },
    ]);
  });

  it('resolves the recorded path for an extension space with a non-empty graph reaching its head ref', async () => {
    const headHash = 'cipher-head';
    const cipherPkg = createAttestedPackage('20260101T0000_init', { from: null, to: headHash });
    const extension = makeSpace({
      spaceId: 'cipherstash',
      headRef: { hash: headHash, invariants: [] },
      packages: [cipherPkg],
    });
    const aggregate = makeAggregate({
      app: makeSpace({ spaceId: 'app' }),
      extensions: [extension],
    });

    const stubPlan = makeSyntheticPlan('postgres');
    const planner = makeStubPlanner({
      kind: 'success',
      plan: stubPlan,
      appliedStatements: [],
      dataLoss: [],
      accessChanges: [],
      temporaryValues: [],
    });

    const result = await planMigration({
      aggregate,
      currentDBState: {
        signaturesBySpaceId: new Map(),
        schemaIntrospection: { tables: {} },
      },
      adapter: STUB_ADAPTER,
      migrations: makeStubMigrations(planner),
      frameworkComponents: [],
      callerPolicy: { ignoreGraphFor: new Set(['app']) },
      operationPolicy: POLICY,
      appSpace: { fromContract: null, statements: [] },
      storageNameOf: (operation) => operation.id,
      accessChangesOf: () => [],
    });

    expect(result.ok).toBe(true);
    const success = result.assertOk();
    // Extension first, then app — matches concatenateSpaceApplyInputs
    // ordering and preserves MigrationRunnerFailure.failingSpace.
    expect(success.applyOrder).toEqual(['cipherstash', 'app']);
    expect(success.perSpace.get('cipherstash')?.strategy).toBe('resolve-recorded-path');
    expect(success.perSpace.get('cipherstash')?.plan.destination.storageHash).toBe(headHash);
    expect(success.perSpace.get('cipherstash')?.plan.targetId).toBe('postgres');
    // App strategy is plan-from-diff per the caller policy.
    expect(success.perSpace.get('app')?.strategy).toBe('plan-from-diff');
  });

  it('declares the no-op state directly for an empty-graph space, never invoking the family planner', async () => {
    const extension = makeSpace({
      spaceId: 'cipherstash',
      headRef: { hash: EMPTY_CONTRACT_HASH, invariants: [] },
    });
    const aggregate = makeAggregate({
      app: makeSpace({ spaceId: 'app' }),
      extensions: [extension],
    });

    // Neither space is in `ignoreGraphFor` and neither has any packages, so
    // both take the empty-graph path — the strongest proof the family
    // planner is never reached for it.
    const planFn = vi.fn(
      (): MigrationPlannerResult => ({
        kind: 'success',
        plan: makeSyntheticPlan('postgres'),
        appliedStatements: [],
        dataLoss: [],
        accessChanges: [],
        temporaryValues: [],
      }),
    );
    const planner: MigrationPlanner<'sql', 'postgres'> = {
      plan: planFn,
      emptyMigration: () => {
        throw new Error('not used');
      },
    };

    const result = await planMigration({
      aggregate,
      currentDBState: {
        signaturesBySpaceId: new Map(),
        schemaIntrospection: { tables: {} },
      },
      adapter: STUB_ADAPTER,
      migrations: makeStubMigrations(planner),
      frameworkComponents: [],
      callerPolicy: { ignoreGraphFor: new Set() },
      operationPolicy: POLICY,
      appSpace: { fromContract: null, statements: [] },
      storageNameOf: (operation) => operation.id,
      accessChangesOf: () => [],
    });

    expect(result.ok).toBe(true);
    const success = result.assertOk();

    const cipherPlan = success.perSpace.get('cipherstash');
    expect(cipherPlan?.strategy).toBe('declared-state');
    expect(cipherPlan?.plan.operations).toEqual([]);
    expect(cipherPlan?.plan.destination.storageHash).toBe(EMPTY_CONTRACT_HASH);
    expect(cipherPlan?.plan.targetId).toBe('postgres');
    expect(cipherPlan?.migrationEdges).toEqual([
      {
        dirName: '',
        migrationHash: EMPTY_CONTRACT_HASH,
        from: '',
        to: EMPTY_CONTRACT_HASH,
        operationCount: 0,
        destinationContractJson: extension.contract(),
      },
    ]);

    expect(success.perSpace.get('app')?.strategy).toBe('declared-state');
    expect(planFn).not.toHaveBeenCalled();
  });

  it('rejects with policyConflict when ignoreGraphFor covers a space that declares non-empty invariants', async () => {
    const extension = makeSpace({
      spaceId: 'cipherstash',
      headRef: { hash: EMPTY_CONTRACT_HASH, invariants: ['cipher:create-v1'] },
    });
    const aggregate = makeAggregate({
      app: makeSpace({ spaceId: 'app' }),
      extensions: [extension],
    });

    const planner = makeStubPlanner({
      kind: 'success',
      plan: makeSyntheticPlan('postgres'),
      appliedStatements: [],
      dataLoss: [],
      accessChanges: [],
      temporaryValues: [],
    });

    const result = await planMigration({
      aggregate,
      currentDBState: {
        signaturesBySpaceId: new Map(),
        schemaIntrospection: { tables: {} },
      },
      adapter: STUB_ADAPTER,
      migrations: makeStubMigrations(planner),
      frameworkComponents: [],
      // ignoreGraphFor a space that requires resolving its recorded path —
      // that's a policy conflict.
      callerPolicy: { ignoreGraphFor: new Set(['app', 'cipherstash']) },
      operationPolicy: POLICY,
      appSpace: { fromContract: null, statements: [] },
      storageNameOf: (operation) => operation.id,
      accessChangesOf: () => [],
    });

    expect(result.ok).toBe(false);
    const failure = result.assertNotOk();
    expect(failure.kind).toBe('policyConflict');
    if (failure.kind !== 'policyConflict') return;
    expect(failure.spaceId).toBe('cipherstash');
    expect(failure.detail).toContain('cipher:create-v1');
  });

  it('rejects with extensionPathUnsatisfiable when the empty-graph space declares non-empty invariants', async () => {
    const extension = makeSpace({
      spaceId: 'cipherstash',
      headRef: { hash: EMPTY_CONTRACT_HASH, invariants: ['cipher:create-v1'] },
    });
    const aggregate = makeAggregate({
      app: makeSpace({ spaceId: 'app' }),
      extensions: [extension],
    });

    const planner = makeStubPlanner({
      kind: 'success',
      plan: makeSyntheticPlan('postgres'),
      appliedStatements: [],
      dataLoss: [],
      accessChanges: [],
      temporaryValues: [],
    });

    const result = await planMigration({
      aggregate,
      currentDBState: {
        signaturesBySpaceId: new Map(),
        schemaIntrospection: { tables: {} },
      },
      adapter: STUB_ADAPTER,
      migrations: makeStubMigrations(planner),
      frameworkComponents: [],
      // Extension is not in ignoreGraphFor, but its graph is empty — an
      // empty graph can't satisfy its non-empty invariants.
      callerPolicy: { ignoreGraphFor: new Set(['app']) },
      operationPolicy: POLICY,
      appSpace: { fromContract: null, statements: [] },
      storageNameOf: (operation) => operation.id,
      accessChangesOf: () => [],
    });

    expect(result.ok).toBe(false);
    const failure = result.assertNotOk();
    expect(failure.kind).toBe('extensionPathUnsatisfiable');
    if (failure.kind !== 'extensionPathUnsatisfiable') return;
    expect(failure.spaceId).toBe('cipherstash');
    expect({ required: failure.required, missing: failure.unsatisfied.missing }).toEqual({
      required: ['cipher:create-v1'],
      missing: ['cipher:create-v1'],
    });
  });

  it('rejects with extensionPathUnreachable when an empty-graph space declares a managed element', async () => {
    // Advancing a signature without migrations (declared-state) is valid only
    // for a space Prisma only reads: it owns nothing there. An
    // extension that declares a managed element but ships no migrations is
    // an authoring bug and must fail loudly, not silently advance.
    const managedContract = createSqlContract({
      target: 'postgres',
      storage: {
        namespaces: {
          unbound: {
            id: 'unbound',
            entries: { table: { widget: {} } },
          },
        },
      },
    });
    const extension = makeSpace({
      spaceId: 'broken-extension',
      contract: managedContract,
      headRef: { hash: 'broken-extension-head', invariants: [] },
    });
    const aggregate = makeAggregate({
      app: makeSpace({ spaceId: 'app' }),
      extensions: [extension],
    });

    const planner = makeStubPlanner({
      kind: 'success',
      plan: makeSyntheticPlan('postgres'),
      appliedStatements: [],
      dataLoss: [],
      accessChanges: [],
      temporaryValues: [],
    });

    const result = await planMigration({
      aggregate,
      currentDBState: {
        signaturesBySpaceId: new Map(),
        schemaIntrospection: { tables: {} },
      },
      adapter: STUB_ADAPTER,
      migrations: makeStubMigrations(planner),
      frameworkComponents: [],
      callerPolicy: { ignoreGraphFor: new Set(['app']) },
      operationPolicy: POLICY,
      appSpace: { fromContract: null, statements: [] },
      storageNameOf: (operation) => operation.id,
      accessChangesOf: () => [],
    });

    expect(result.ok).toBe(false);
    const failure = result.assertNotOk();
    expect(failure).toEqual({
      kind: 'extensionPathUnreachable',
      spaceId: 'broken-extension',
      target: 'broken-extension-head',
    });
  });

  it.each(['external', 'observed'] as const)(
    'declares the no-op state for an empty-graph space whose elements are all %s',
    async (control) => {
      const readOnlyContract = {
        ...createSqlContract({
          target: 'postgres',
          storage: {
            namespaces: {
              unbound: {
                id: 'unbound',
                entries: { table: { platform_users: {} } },
              },
            },
          },
        }),
        defaultControlPolicy: control,
      };
      const extension = makeSpace({
        spaceId: 'supabase-like',
        contract: readOnlyContract,
        headRef: { hash: 'supabase-like-head', invariants: [] },
      });
      const aggregate = makeAggregate({
        app: makeSpace({ spaceId: 'app' }),
        extensions: [extension],
      });

      const planner = makeStubPlanner({
        kind: 'success',
        plan: makeSyntheticPlan('postgres'),
        appliedStatements: [],
        dataLoss: [],
        accessChanges: [],
        temporaryValues: [],
      });

      const result = await planMigration({
        aggregate,
        currentDBState: {
          signaturesBySpaceId: new Map(),
          schemaIntrospection: { tables: {} },
        },
        adapter: STUB_ADAPTER,
        migrations: makeStubMigrations(planner),
        frameworkComponents: [],
        callerPolicy: { ignoreGraphFor: new Set(['app']) },
        operationPolicy: POLICY,
        appSpace: { fromContract: null, statements: [] },
        storageNameOf: (operation) => operation.id,
        accessChangesOf: () => [],
      });

      expect(result.ok).toBe(true);
      const success = result.assertOk();
      const plan = success.perSpace.get('supabase-like');
      expect(plan?.strategy).toBe('declared-state');
      expect(plan?.plan.operations).toEqual([]);
      expect(plan?.plan.destination.storageHash).toBe('supabase-like-head');
    },
  );

  it('forwards plan-from-diff planner failures as planFromDiffFailed', async () => {
    const aggregate = makeAggregate({
      app: makeSpace({ spaceId: 'app' }),
    });
    const failingPlanner = makeStubPlanner({
      kind: 'failure',
      conflicts: [
        { kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED', summary: 'incompatible column type' },
      ],
    });

    const result = await planMigration({
      aggregate,
      currentDBState: {
        signaturesBySpaceId: new Map(),
        schemaIntrospection: { tables: {} },
      },
      adapter: STUB_ADAPTER,
      migrations: makeStubMigrations(failingPlanner),
      frameworkComponents: [],
      callerPolicy: { ignoreGraphFor: new Set(['app']) },
      operationPolicy: POLICY,
      appSpace: { fromContract: null, statements: [] },
      storageNameOf: (operation) => operation.id,
      accessChangesOf: () => [],
    });

    expect(result.ok).toBe(false);
    const failure = result.assertNotOk();
    expect(failure.kind).toBe('planFromDiffFailed');
    if (failure.kind !== 'planFromDiffFailed') return;
    expect(failure.spaceId).toBe('app');
    expect(failure.conflicts).toHaveLength(1);
  });
});
