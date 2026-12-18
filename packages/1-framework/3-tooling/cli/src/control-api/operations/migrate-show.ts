/**
 * Read-only preview core for `migrate --dry-run`: computes the migration path through the same planSpacePath seam the real apply uses, stopping before any write boundary.
 */

import type { PrismaConfig } from '@internal/config/config-types';
import type { ChangeStrategy, LeftoverSignature } from '@internal/framework-components/control';
import type {
  AggregateContractSpace,
  ContractSpaceAggregate,
} from '@internal/migration-tools/aggregate-loading';
import {
  type PerSpacePlan,
  spacesInApplyOrder,
} from '@internal/migration-tools/aggregate-planning';
import {
  contractHashAtSignature,
  signaturesOutsideAggregate,
} from '@internal/migration-tools/aggregate-verification';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { MigrationToolsError } from '@internal/migration-tools/errors';
import { readRefs } from '@internal/migration-tools/ref-files';
import type { NamedRef, Refs } from '@internal/migration-tools/refs';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import { notOk, ok, type Result } from '@internal/utils/result';
import { type CliStructuredError, errorRuntime } from '../../utils/cli-errors';
import {
  closeQuietly,
  migrationDirResolutionFor,
  resolveMigrationPaths,
} from '../../utils/command-helpers';
import { errorPermitPolicyChangeNeedsRef } from '../../utils/policy-errors';
import type { CliInvocation } from '../../utils/printed-command';
import { createControlClient } from '../client';
import type {
  CreateControlClient,
  MigratePathDecision,
  MigrateTarget,
  PerSpaceExecutionEntry,
} from '../types';
import { errorFromCaught } from './caught-errors';
import { buildReadAggregate } from './contract-space-aggregate-loader';
import { contractStoringOfConfig } from './contract-storing';
import { checkRunPolicies, databasePoliciesInForce } from './database-policies';
import {
  migratePathDecisionOf,
  neverPlannedSpaceFailure,
  planEverySpace,
  planSpaces,
  refuseForbiddenMigrations,
  type SpacePathOutcome,
  unreachableSpaceFailure,
} from './migrate';
import { appSpaceOf, type DatabasePosition, databasePositionOf } from './plan-arguments';
import {
  liveSignatureUse,
  requireDatabaseForLiveSignatureUse,
  resolveContractRef,
} from './ref-resolution';
import { buildPerSpaceBreakdown } from './run-migration';

/**
 * One migration that will run in a `migrate --dry-run` preview, in execution order.
 */
export interface MigrateShowMigration {
  readonly spaceId: string;
  readonly dirName: string;
  readonly migrationHash: string;
  readonly from: string;
  readonly to: string;
}

export interface ExecuteMigrateShowPlanOptions {
  readonly config: PrismaConfig;
  /** Directory the command was invoked from. */
  readonly cwd: string;
  readonly db?: string;
  readonly to?: string;
  readonly from?: string;
  /** Consents to the ref's declared policies, as `db migrate --permit-policy-change` would. */
  readonly permitPolicyChange?: boolean;
  /** The command line printed advice repeats. */
  readonly invocation: CliInvocation;
  /** Client factory used when the plan needs the live DB signature; defaults to the real client. */
  readonly createClient?: CreateControlClient;
  /**
   * Invoked once, after refs/aggregate/--to resolution succeeds and before any DB connection —
   * exactly where the CLI renders its styled header today.
   */
  readonly onPreflightComplete?: (ctx: {
    readonly configPath: string;
    readonly migrationsRelative: string;
    readonly dbConnection: unknown | undefined;
    readonly hasExplicitFrom: boolean;
  }) => void;
}

export interface MigrateShowPlanSuccess {
  readonly aggregate: ContractSpaceAggregate;
  readonly contractHash: string;
  readonly migrations: readonly MigrateShowMigration[];
  /** Each space with a plan, and the operations it would run, in the order `db migrate` would run them. */
  readonly perSpace: readonly PerSpaceExecutionEntry[];
  /** How the application space's path was chosen, as `db migrate` would choose it. */
  readonly pathDecision?: MigratePathDecision;
  /** The storage hash the application space's path ends at. */
  readonly targetHash: string;
  readonly summary: string;
  /** Present when the preview read the database: the signature hash, or the empty contract, of each space whose plan uses the signature. */
  readonly databaseSignatureHashBySpace?: ReadonlyMap<string, string>;
  /** The signatures of spaces the project no longer has that `db migrate` would remove, when the preview read the database's signatures and the real run would call the runner: migrations would run, or the database's policies would be recorded. */
  readonly signaturesToRemove?: readonly LeftoverSignature[];
}

/**
 * Computes the path through the SAME seam as `executeMigrate`:
 * - `readAllSignatures()` for the from-state (when no `--from` is given), preserving
 *   the full signature including `invariants` (not just `storageHash`).
 * - `planSpacePath()` (shared with `executeMigrate`) for per-space path selection,
 *   which feeds `resolveRecordedPath()` with the same target hash, target invariants,
 *   and current signature as the real apply path uses.
 *
 * Returns BEFORE any write boundary (`runMigration` / signature / DDL). No
 * DB state is mutated.
 */
export async function executeMigrateShowPlan(
  options: ExecuteMigrateShowPlanOptions,
): Promise<Result<MigrateShowPlanSuccess, CliStructuredError>> {
  const config = options.config;
  const storing = contractStoringOfConfig(config);
  if (!storing.ok) return storing;
  const { configPath, migrationsDir, migrationsRelative, refsDir } = resolveMigrationPaths(
    config,
    options.cwd,
  );

  const dbConnection = options.db ?? config.db?.connection;
  const driver = config.driver;
  const hasExplicitFrom = options.from !== undefined;
  const { liveOrigin, liveTarget, needsDatabase } = liveSignatureUse({
    from: options.from,
    to: options.to,
  });

  const missingDb = requireDatabaseForLiveSignatureUse({
    from: options.from,
    to: options.to,
    dbConnection,
    hasDriver: driver !== undefined,
    commandName: 'db migrate --dry-run',
  });
  if (missingDb) {
    return notOk(missingDb);
  }

  let allRefs: Refs = {};
  try {
    allRefs = await readRefs(refsDir);
  } catch (error) {
    if (MigrationToolsError.is(error)) {
      return notOk(error);
    }
    throw error;
  }

  const loaded = await buildReadAggregate(config, { migrationsDir });
  if (!loaded.ok) {
    return notOk(loaded.failure);
  }
  const { aggregate, contractHash, storageNameOf, accessChangesOf, databaseConfigLocation } =
    loaded.value;
  const appGraph = aggregate.app.graph();

  // Resolve the --to target (defaults to the on-disk contract, same as migrate).
  // Also capture the ref's invariants so planSpacePath feeds resolveRecordedPath the
  // same target invariants that real migrate would use (refInvariants ?? headRef.invariants).
  let targetHash: string = contractHash;
  let refInvariants: readonly string[] | undefined;
  let namedRef: NamedRef | undefined;
  let targetsEmittedContract = !liveTarget;
  const refContext = {
    graph: appGraph,
    refs: allRefs,
    contractHash,
    migrationDirResolution: migrationDirResolutionFor(config, options.cwd),
  };
  if (options.to && !liveTarget) {
    const toResult = resolveContractRef(options.to, refContext);
    if (!toResult.ok) {
      return notOk(toResult.failure);
    }
    targetHash = toResult.value.hash;
    targetsEmittedContract = toResult.value.provenance.kind === 'reserved-contract';
    if (toResult.value.provenance.kind === 'ref') {
      const refName = toResult.value.provenance.refName;
      const refEntry = allRefs[refName];
      if (refEntry) {
        refInvariants = refEntry.invariants;
        namedRef = { name: refName, ...refEntry };
      }
    }
  }

  if (options.permitPolicyChange === true && namedRef === undefined) {
    return notOk(errorPermitPolicyChangeNeedsRef({ command: 'db migrate', to: options.to }));
  }

  options.onPreflightComplete?.({
    configPath,
    migrationsRelative,
    dbConnection,
    hasExplicitFrom,
  });

  // Resolve the from-state.
  // - Explicit --from other than @db: parse it offline (no connection).
  // - Omitted or @db: read the live DB signatures via the client's readAllSignatures().
  //
  // Full signature records (storageHash + invariants) are preserved so planSpacePath
  // can feed resolveRecordedPath the complete currentSignature. A stripped { storageHash, invariants: [] }
  // signature would produce a different `required` set and a different (incorrect) path.
  type LiveSignature = { readonly storageHash: string; readonly invariants: readonly string[] };
  const signatureBySpace = new Map<string, LiveSignature | null>();
  let databaseSignatures: ReadonlyMap<string, LiveSignature> | undefined;
  const allSpaces: ReadonlyArray<AggregateContractSpace> = [aggregate.app, ...aggregate.extensions];
  const planInputs = () => ({
    aggregate,
    signatures: signatureBySpace,
    appTarget: { hash: targetHash, invariants: refInvariants, refName: undefined },
    storageNameOf,
    accessChangesOf,
  });
  let outcomes: ReadonlyMap<string, SpacePathOutcome> | undefined;
  let offlineFromHash: string | undefined;

  if (options.from !== undefined && !liveOrigin) {
    const fromResult = resolveContractRef(options.from, refContext);
    if (!fromResult.ok) {
      return notOk(fromResult.failure);
    }
    // The --from contract carries a hash and no invariants, and applies to the app
    // space only. Extension spaces stay out of signatureBySpace, so they plan from the
    // empty contract to their own head.
    const fromHash = fromResult.value.hash;
    offlineFromHash = fromHash;
    const offlineSignature: LiveSignature | null =
      fromHash === EMPTY_CONTRACT_HASH ? null : { storageHash: fromHash, invariants: [] };
    signatureBySpace.set(aggregate.app.spaceId, offlineSignature);
  }

  let changeInForce: readonly ChangeStrategy[] | undefined;
  let writesPolicies = false;
  if (needsDatabase && driver !== undefined) {
    const client = (options.createClient ?? createControlClient)({
      family: config.family,
      target: config.target,
      adapter: config.adapter,
      driver,
      extensions: config.extensions ?? [],
    });
    try {
      await client.connect(dbConnection);
      const allSignatures = await client.readAllSignatures();
      databaseSignatures = allSignatures;
      const appSignature = allSignatures.get(aggregate.app.spaceId);
      // Store the full signature record (storageHash + invariants) per space.
      if (liveOrigin) {
        for (const space of allSpaces) {
          const signature = allSignatures.get(space.spaceId);
          signatureBySpace.set(space.spaceId, signature ?? null);
        }
      }
      if (liveTarget) {
        targetHash = contractHashAtSignature(appSignature);
      }
      const inForce = databasePoliciesInForce(
        await client.readDatabaseConfig(),
        databaseConfigLocation,
      );
      changeInForce = inForce.change;
      // Whichever end of the preview the database supplies, its signatures are checked against their
      // graphs exactly as db migrate checks them.
      const checked = await planEverySpace({
        ...planInputs(),
        signatures: allSignatures,
        migrationsDir,
        invocation: options.invocation,
        readLedger: (spaceId) => client.readLedger(spaceId),
        change: inForce.change,
      });
      if (!checked.ok) {
        return notOk(checked.failure);
      }
      // The preview refuses a run the database's policies would refuse, with the same envelope.
      const permitted = checkRunPolicies({
        command: 'db migrate',
        app: appSpaceOf(aggregate),
        signatures: allSignatures,
        inForce,
        ref: namedRef,
        permitPolicyChange: options.permitPolicyChange ?? false,
        overrideChangePolicy: false,
        targetHash,
        invocation: options.invocation,
      });
      if (!permitted.ok) {
        return notOk(permitted.failure);
      }
      writesPolicies = permitted.value.toWrite !== undefined;
      const forbidden = refuseForbiddenMigrations({
        appSpaceId: aggregate.app.spaceId,
        checked: permitted.value,
        ref: namedRef,
        outcomes: checked.value,
        invocation: options.invocation,
      });
      if (forbidden !== undefined) {
        return notOk(forbidden);
      }
      if (liveOrigin) {
        outcomes = checked.value;
      }
    } catch (error) {
      return notOk(
        errorFromCaught(
          error,
          (message) => `Failed to read the database's contract signature: ${message}`,
          {
            connection: typeof dbConnection === 'string' ? dbConnection : undefined,
          },
        ),
      );
    } finally {
      await closeQuietly(client);
    }
  }

  // Walk the path via planSpacePath — the same helper executeMigrate uses.
  // planSpacePath feeds resolveRecordedPath identical inputs (targetHash, targetInvariants,
  // currentSignature with full invariants), so the preview path is always the path migrate runs.
  //
  // An offline --from is not a database signature, so a --from outside the graph is a path that does
  // not exist rather than MIGRATION.SIGNATURE_NOT_IN_GRAPH.
  const planned = outcomes ?? planSpaces(planInputs());
  const requestedTarget: MigrateTarget | undefined = targetsEmittedContract
    ? undefined
    : namedRef === undefined
      ? { kind: 'hash', hash: targetHash }
      : { kind: 'ref', ref: namedRef };
  /** Where a space is by `signatureHash`; the application space under an offline `--from` is at that contract, the empty one included. */
  const positionOf = (spaceId: string, signatureHash: string | undefined): DatabasePosition =>
    databasePositionOf(
      signatureHash ?? (spaceId === aggregate.app.spaceId ? offlineFromHash : undefined),
    );
  const orderedMigrations: MigrateShowMigration[] = [];
  const orderedPlans: { readonly spaceId: string; readonly entry: PerSpacePlan }[] = [];
  for (const space of spacesInApplyOrder(aggregate)) {
    const outcome = planned.get(space.spaceId);
    if (outcome === undefined) {
      throw new InvariantError(`Unreachable: no planned outcome for space "${space.spaceId}"`);
    }

    if (outcome.kind === 'at-head') {
      // Empty-graph space already at target — nothing to run for this space.
      continue;
    }
    if (outcome.kind === 'never-planned') {
      return notOk(
        neverPlannedSpaceFailure(
          { ...outcome, position: positionOf(outcome.spaceId, outcome.liveSignature?.storageHash) },
          {
            appSpaceId: aggregate.app.spaceId,
            appSpace: appSpaceOf(aggregate),
            migrationsDir,
            target: requestedTarget,
            invocation: options.invocation,
            change: changeInForce,
          },
        ),
      );
    }
    if (outcome.kind === 'unreachable' || outcome.kind === 'signature-outside-graph') {
      return notOk(
        unreachableSpaceFailure(
          {
            spaceId: outcome.spaceId,
            fromHash:
              outcome.kind === 'signature-outside-graph'
                ? outcome.signatureHash
                : contractHashAtSignature(outcome.liveSignature),
            targetHash: outcome.targetHash,
            position: positionOf(
              outcome.spaceId,
              outcome.kind === 'signature-outside-graph'
                ? outcome.signatureHash
                : outcome.liveSignature?.storageHash,
            ),
          },
          {
            appSpaceId: aggregate.app.spaceId,
            appSpace: appSpaceOf(aggregate),
            target: requestedTarget,
            invocation: options.invocation,
            change: changeInForce,
          },
        ),
      );
    }
    if (outcome.kind === 'unsatisfiable') {
      return notOk(
        errorRuntime(
          'MIGRATION.NO_INVARIANT_PATH',
          `Missing required invariants for space "${outcome.spaceId}"`,
          {
            why: `The path requires invariants not available on disk: ${outcome.missing.join(', ')}`,
            fix: 'Add a migration on the path that runs `dataTransform({ invariantId: "<id>", … })` for each missing invariant, or retarget the ref to a hash whose path already provides them.',
            meta: { spaceId: outcome.spaceId, missing: [...outcome.missing] },
          },
        ),
      );
    }

    orderedPlans.push({ spaceId: space.spaceId, entry: outcome.plan });
    for (const edge of outcome.plan.migrationEdges) {
      orderedMigrations.push({
        spaceId: space.spaceId,
        dirName: edge.dirName,
        migrationHash: edge.migrationHash,
        from: edge.from,
        to: edge.to,
      });
    }
  }

  const count = orderedMigrations.length;
  const summary =
    count === 0
      ? 'Already up to date — nothing to run'
      : `${count} migration${count === 1 ? '' : 's'} will run`;

  const spacesUsingSignature = liveOrigin ? allSpaces : [aggregate.app];
  const databaseSignatureHashBySpace =
    databaseSignatures === undefined
      ? undefined
      : new Map(
          spacesUsingSignature.map((space) => [
            space.spaceId,
            contractHashAtSignature(databaseSignatures.get(space.spaceId)),
          ]),
        );

  const signaturesToRemove =
    liveOrigin && databaseSignatures !== undefined && (count > 0 || writesPolicies)
      ? (
          await signaturesOutsideAggregate({
            aggregate,
            signatures: databaseSignatures,
            migrationsDir,
          })
        ).leftover
      : [];

  const appPlan = orderedPlans.find(({ spaceId }) => spaceId === aggregate.app.spaceId)?.entry;
  const pathDecision = appPlan === undefined ? undefined : migratePathDecisionOf(appPlan);
  return ok({
    aggregate,
    contractHash,
    migrations: orderedMigrations,
    perSpace: buildPerSpaceBreakdown(orderedPlans, aggregate.app.spaceId, {
      includeSignatures: false,
    }),
    ...ifDefined('pathDecision', pathDecision),
    targetHash,
    summary,
    ...ifDefined('databaseSignatureHashBySpace', databaseSignatureHashBySpace),
    ...(signaturesToRemove.length > 0 ? { signaturesToRemove } : {}),
  });
}
