import type { PrismaConfig } from '@internal/config/config-types';
import { ormConfigSection } from '@internal/config-loader';
import type { Contract } from '@internal/contract/types';
import {
  type ControlFamilyInstance,
  createControlStack,
  type LeftoverSignature,
} from '@internal/framework-components/control';
import type { ContractSpaceAggregate } from '@internal/migration-tools/aggregate-loading';
import { contractHashAtSignature } from '@internal/migration-tools/aggregate-verification';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { contractSnapshotDir } from '@internal/migration-tools/contract-snapshot-store';
import { advanceRef } from '@internal/migration-tools/ref-files';
import { isLiveSignatureRef } from '@internal/migration-tools/ref-resolution';
import type { RefEntry } from '@internal/migration-tools/refs';
import { blindCast, castAs } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError, isInvariantError } from '@internal/utils/invariant-error';
import type { Block, Presentations } from '@prisma/cli-engine';
import { flag } from '@prisma/cli-engine';
import type {
  CliStructuredError,
  Diagnostic,
  NextAction,
  Result,
} from '@prisma/cli-engine/protocol';
import { notOk, ok } from '@prisma/cli-engine/protocol';
import { join } from 'pathe';
import {
  errorFromCaught,
  readFailureReportedAsItself,
} from '../control-api/operations/caught-errors';
import { mapContractAtError } from '../control-api/operations/contract-at-errors';
import {
  loadContractSpaceAggregateForCli,
  refuseContractSpaceIntegrity,
} from '../control-api/operations/contract-space-aggregate-loader';
import { contractStoringOfConfig } from '../control-api/operations/contract-storing';
import { databasePoliciesInForce } from '../control-api/operations/database-policies';
import { refuseUnknownInvariants } from '../control-api/operations/invariants';
import { planEverySpace } from '../control-api/operations/migrate';
import {
  executeMigrateShowPlan,
  type MigrateShowMigration,
  refuseDryRunWithoutDatabase,
} from '../control-api/operations/migrate-show';
import type { RefPointerWriter } from '../control-api/operations/ref-advancement';
import {
  type RefResolutionContext,
  resolveContractRef,
  retryCommandFor,
} from '../control-api/operations/ref-resolution';
import type {
  ControlClient,
  CreateControlClient,
  MigrateSuccess,
  MigrateTarget,
} from '../control-api/types';
import { errorAdvanceRefArgConflict, errorContractValidationFailed } from '../utils/cli-errors';
import {
  closeQuietly,
  maskConnectionUrl,
  migrationDirResolutionFor,
} from '../utils/command-helpers';
import { ALL_CONTRACT_REF_FORMS } from '../utils/contract-ref-forms';
import { contractValidationMeta } from '../utils/contract-validation-meta';
import { toDeclaredExtensionsFromRaw } from '../utils/extension-pack-inputs';
import {
  migrateShowRunListRows,
  renderMigrateShowGraph,
} from '../utils/formatters/migrate-show-render';
import { TONE_MIGRATION_GRAPH_PALETTE } from '../utils/formatters/migration-graph-palette';
import { createToneMigrationListStyler } from '../utils/formatters/migration-list-styler';
import { toneDrawing } from '../utils/formatters/tone-markup';
import { configuredExtensionIdsOf } from '../utils/leftover-extension';
import { runCommandAction } from '../utils/next-actions';
import { errorPermitPolicyChangeNeedsRef } from '../utils/policy-errors';
import {
  type CliInvocation,
  cliCommand,
  cliInvocation,
  rerunFlags,
} from '../utils/printed-command';
import { snapshotVerifierFor } from '../utils/snapshot-content-verification';
import { leftoverSignatureBlocks, perSpaceBlocks } from './db/migration-blocks';
import { prepareMigrationRun, readRunContract, refuseTargetWithoutMigrations } from './db/prepare';
import {
  advanceRefAfterChange,
  DEFAULT_ADVANCE_REF,
  prepareRefAdvancement,
  type RefAdvancement,
  refAdvancementDecision,
  refAdvancementRefusal,
} from './db/ref-advancement';
import { createRunRecord } from './db/run-record';
import { unrecordedSnapshotWarning } from './db/unrecorded-snapshots';
import { defineOrmCommand } from './define-command';
import {
  advanceRefFlag,
  dbFlag,
  noAdvanceRefFlag,
  permitPolicyChangeFlag,
  REF_ADVANCEMENT_HELP,
} from './flags';
import { displayPath, migrationsDirFor } from './migration/paths';
import { normalizeError } from './normalize-error';
import { type DbMigrateOutput, dbMigrateApplyOutputOf, dbMigrateOutputOf } from './output/db';
import { outputSchemaSpecifier } from './output/schema-files';
import { prismaContractSpaceAppliedReporter } from './prisma-contract-space-report';
import { controlProgressReporter } from './progress';

/** What `migrate --dry-run` reports. Read-only; no writes performed. */
interface MigrateShowDocument {
  readonly migrations: readonly MigrateShowMigration[];
  readonly summary: string;
}

interface MigrateDocument {
  readonly success: MigrateSuccess;
  readonly advancedRef: { readonly name: string; readonly hash: string } | null;
}

function deserializeRunContract(
  familyInstance: ControlFamilyInstance<string, unknown>,
  contractJson: Record<string, unknown>,
  contractPath: string,
): Result<Contract, CliStructuredError> {
  try {
    return ok(familyInstance.deserializeContract(contractJson));
  } catch (error) {
    const asItself = readFailureReportedAsItself(error, contractPath);
    if (asItself !== undefined) return notOk(normalizeError(asItself));
    return notOk(
      normalizeError(
        errorContractValidationFailed(
          `Contract at ${contractPath} failed to deserialize: ${error instanceof Error ? error.message : String(error)}`,
          { where: { path: contractPath }, meta: contractValidationMeta(error) },
        ),
      ),
    );
  }
}

interface ContractToApply {
  readonly applyContract: Contract;
  readonly snapshotContractJson: Record<string, unknown>;
  readonly snapshotContractPath: string;
}

/**
 * The contract the run applies: with `--to` on a migration's destination, that migration's stored
 * contract; otherwise the emitted contract.
 */
async function contractToApply(args: {
  readonly aggregate: ContractSpaceAggregate;
  /** The contract `--to` named, when it was given. */
  readonly target: { readonly hash: string; readonly refName: string | undefined } | undefined;
  readonly appContract: Contract;
  readonly contractJson: Record<string, unknown>;
  readonly contractPath: string;
  readonly migrationsDir: string;
  readonly invocation: CliInvocation;
}): Promise<Result<ContractToApply, CliStructuredError>> {
  const { aggregate, target, appContract } = args;
  const emitted = {
    applyContract: appContract,
    snapshotContractJson: args.contractJson,
    snapshotContractPath: args.contractPath,
  };
  if (target === undefined) return ok(emitted);
  if (!aggregate.app.packages.some((p) => p.metadata.to === target.hash)) return ok(emitted);
  try {
    const at = await aggregate.app.contractAt(
      target.hash,
      target.refName === undefined ? undefined : { refName: target.refName },
    );
    return ok({
      applyContract: at.contract,
      snapshotContractJson: blindCast<
        Record<string, unknown>,
        'contractAt reads the stored contract.json, whose top level is a JSON object by construction'
      >(at.contractJson),
      snapshotContractPath: join(
        contractSnapshotDir(args.migrationsDir, target.hash),
        'contract.json',
      ),
    });
  } catch (error) {
    const mapped = mapContractAtError(error, {
      artifactRole: 'to',
      invocation: args.invocation,
      ...(target.hash === appContract.storage.storageHash
        ? { atHeadOf: { spaceId: aggregate.app.spaceId, reachedByMigration: true } }
        : {}),
    });
    if (!mapped.ok) {
      return notOk(normalizeError(mapped.failure));
    }
    throw error;
  }
}

/** What the run checks before it changes the database to write the ref it advances, checked without writing it. */
async function previewRefAdvancement(args: {
  readonly name: string;
  readonly targetHash: string;
  readonly toApply: ContractToApply;
  readonly config: PrismaConfig;
  readonly createClient: CreateControlClient;
}): Promise<Result<void, CliStructuredError>> {
  const { config } = args;
  if (config.driver === undefined) {
    throw new InvariantError('The dry run has a driver, as reading the database required');
  }
  const client = args.createClient({
    family: config.family,
    target: config.target,
    adapter: config.adapter,
    driver: config.driver,
    extensions: config.extensions ?? [],
  });
  try {
    const prepared = await prepareRefAdvancement({
      name: args.name,
      targetHash: args.targetHash,
      migrationsDir: migrationsDirFor(config),
      contractJson: args.toApply.snapshotContractJson,
      contractJsonPath: args.toApply.snapshotContractPath,
      config,
      client,
    });
    return prepared.ok ? ok(undefined) : notOk(normalizeError(prepared.failure));
  } finally {
    await closeQuietly(client);
  }
}

function statusAction(invocation: CliInvocation): NextAction {
  return runCommandAction(
    'Check every space against the database',
    cliCommand(invocation, 'migration status'),
  );
}

function refNotAdvancedToEmptyDiagnostic(invocation: CliInvocation, refHash: string): Diagnostic {
  return {
    code: 'MIGRATION.REF_NOT_ADVANCED_TO_EMPTY',
    severity: 'warn',
    summary: `Ref "${DEFAULT_ADVANCE_REF}" still names ${refHash}, but the database is now at the empty contract`,
    why: `The empty contract is where the planner starts, not a contract a ref can name, so db migrate neither moved ref "${DEFAULT_ADVANCE_REF}" nor deleted it. The next migration plan starts from the contract the ref names.`,
    nextActions: [
      runCommandAction(
        `If this is your development database: remove ref "${DEFAULT_ADVANCE_REF}", so the next migration plan asks where to start`,
        cliCommand(invocation, 'migration ref delete', [DEFAULT_ADVANCE_REF]),
      ),
    ],
  };
}

function fromField(from: string): string | undefined {
  return from === EMPTY_CONTRACT_HASH ? undefined : from;
}

/**
 * The route the migration will take. The graph is a drawing — the engine cannot
 * derive a lane gutter — and the ordered list under it is drawn with the same
 * widths so every arrow lands in one column.
 */
function showPresentations(inputs: {
  readonly document: MigrateShowDocument;
  readonly output: DbMigrateOutput;
  readonly graph: string;
  readonly runList: readonly string[];
  readonly migrationsDir: string;
  readonly database: string | undefined;
  readonly to: string | undefined;
  readonly signaturesToRemove: readonly LeftoverSignature[] | undefined;
  readonly configuredExtensionIds: ReadonlySet<string>;
  readonly invocation: CliInvocation;
}): Presentations {
  const { document, graph, runList, output } = inputs;
  const count = document.migrations.length;
  return {
    stdout: () =>
      document.migrations.map((migration) => [
        migration.spaceId,
        migration.dirName,
        fromField(migration.from),
        migration.to,
      ]),
    next: () => [],
    human: (): readonly Block[] => [
      {
        kind: 'fields',
        rail: true,
        rows: [
          { label: 'migrations', value: inputs.migrationsDir },
          ...(inputs.database === undefined ? [] : [{ label: 'database', value: inputs.database }]),
          ...(inputs.to === undefined ? [] : [{ label: 'to', value: inputs.to }]),
        ],
      },
      ...(graph.length === 0 ? [] : [{ kind: 'drawing' as const, lines: toneDrawing(graph) }]),
      ...(count === 0
        ? [{ kind: 'summary' as const, status: 'info' as const, text: document.summary }]
        : [
            {
              kind: 'summary' as const,
              status: 'info' as const,
              text: `The following ${count} migration${count === 1 ? '' : 's'} will run:`,
            },
            { kind: 'drawing' as const, lines: toneDrawing(runList.join('\n')) },
            {
              kind: 'summary' as const,
              status: 'info' as const,
              text: "From the database, a dry run reads only Prisma's own records. The run can still stop, for example because of the database's version, missing permissions or the data.",
            },
          ]),
      ...leftoverSignatureBlocks(
        inputs.signaturesToRemove,
        'would remove',
        inputs.configuredExtensionIds,
        inputs.invocation,
      ),
    ],
    json: () => output,
  };
}

/** The contract that the signature of `spaceId` names, or `undefined` if there is no signature or it can't be read, for example because the connection is gone. */
async function appSignatureHash(
  client: Pick<ControlClient, 'readAllSignatures'>,
  spaceId: string,
): Promise<string | undefined> {
  try {
    return (await client.readAllSignatures()).get(spaceId)?.storageHash;
  } catch (error) {
    if (isInvariantError(error)) throw error;
    return undefined;
  }
}

function applyPresentations(inputs: {
  readonly document: MigrateDocument;
  readonly output: DbMigrateOutput;
  readonly migrationsDir: string;
  readonly database: string | undefined;
  readonly to: string | undefined;
  readonly invocation: CliInvocation;
  readonly configuredExtensionIds: ReadonlySet<string>;
}): Presentations {
  const { success, advancedRef: advanced } = inputs.document;
  return {
    stdout: () =>
      success.applied.map((migration) => [
        migration.spaceId,
        migration.dirName,
        fromField(migration.from),
        migration.to,
        migration.operationsExecuted,
      ]),
    human: (): readonly Block[] => [
      {
        kind: 'fields',
        rail: true,
        rows: [
          { label: 'migrations', value: inputs.migrationsDir },
          ...(inputs.database === undefined ? [] : [{ label: 'database', value: inputs.database }]),
          ...(inputs.to === undefined ? [] : [{ label: 'to', value: inputs.to }]),
        ],
      },
      { kind: 'summary', status: 'ok', text: success.summary },
      ...(success.perSpace.length === 0 ? [] : perSpaceBlocks(success.perSpace, 'apply')),
      ...leftoverSignatureBlocks(
        success.removedSignatures,
        'removed',
        inputs.configuredExtensionIds,
        inputs.invocation,
      ),
      ...leftoverSignatureBlocks(
        success.signaturesNotRemoved,
        'not removed after apply',
        inputs.configuredExtensionIds,
        inputs.invocation,
      ),
      ...(advanced === null
        ? []
        : [
            {
              kind: 'summary' as const,
              status: 'ok' as const,
              text: [
                { text: `Advanced ref "${advanced.name}" → ` },
                { text: advanced.hash, tone: 'identifier' as const },
              ],
            },
          ]),
    ],
    json: () => inputs.output,
    next: () => [statusAction(inputs.invocation)],
  };
}

interface RequestedTarget {
  readonly entry: RefEntry | undefined;
  readonly refName: string | undefined;
}

const EMITTED_CONTRACT_TARGET: RequestedTarget = { entry: undefined, refName: undefined };

function migrateTargetOf({ entry, refName }: RequestedTarget): MigrateTarget | undefined {
  if (entry === undefined) return undefined;
  return refName === undefined
    ? { kind: 'hash', hash: entry.hash }
    : { kind: 'ref', ref: { name: refName, ...entry } };
}

/**
 * `--to` as a contract the app graph knows. A ref target keeps the invariants
 * the ref declares; a bare hash or `@empty` carries none. An omitted `--to`
 * and `@contract` both target the emitted contract. `@db` is not resolved
 * here: it needs the live signature, which is read only once the connection is
 * open.
 */
function resolveRequestedTarget(
  to: string | undefined,
  context: RefResolutionContext,
): Result<RequestedTarget, CliStructuredError> {
  if (to === undefined) {
    return ok(EMITTED_CONTRACT_TARGET);
  }
  const resolved = resolveContractRef(to, context);
  if (!resolved.ok) {
    return notOk(normalizeError(resolved.failure));
  }
  if (resolved.value.provenance.kind === 'reserved-contract') {
    return ok(EMITTED_CONTRACT_TARGET);
  }
  if (resolved.value.provenance.kind !== 'ref') {
    return ok({ entry: { hash: resolved.value.hash, invariants: [] }, refName: undefined });
  }
  const refName = resolved.value.provenance.refName;
  return ok({ entry: context.refs[refName], refName });
}

function liveSignatureTarget(
  appSignature: { readonly storageHash: string } | null,
): RequestedTarget {
  return {
    entry: { hash: contractHashAtSignature(appSignature), invariants: [] },
    refName: undefined,
  };
}

export function createMigrateCommand(
  createClient: CreateControlClient,
  writeRefPointer: RefPointerWriter = advanceRef,
) {
  return defineOrmCommand({
    help: {
      summary: 'Apply planned migrations to advance the database',
      description:
        'Walks every contract space (app + extensions) and applies pending on-disk\n' +
        'migrations in canonical order (extensions alphabetically, then app). It\n' +
        'replays the on-disk migration graph and never invents an edge. Use --to to\n' +
        'target a specific contract and --dry-run for a read-only preview of the route\n' +
        'it would take from where the database is.\n' +
        `${REF_ADVANCEMENT_HELP}\n` +
        'No ref advances to the empty contract.',
      examples: [
        'db migrate',
        'db migrate --db $DATABASE_URL',
        'db migrate --no-advance-ref',
        'db migrate --to production',
        'db migrate --dry-run',
        'db migrate --dry-run --to production',
      ],
    },
    outputSchema: outputSchemaSpecifier('db migrate'),
    args: {
      flags: {
        db: dbFlag,
        to: flag.string({
          brief: `Target contract reference (${ALL_CONTRACT_REF_FORMS})`,
          placeholder: 'contract',
        }),
        advanceRef: advanceRefFlag,
        noAdvanceRef: noAdvanceRefFlag,
        dryRun: flag.boolean({ brief: 'Preview the migration route without applying (read-only)' }),
        permitPolicyChange: permitPolicyChangeFlag,
      },
    },
    needs: { config: ormConfigSection },
    handler: async (args, ctx) => {
      if (args.flags.noAdvanceRef && args.flags.advanceRef !== undefined) {
        return notOk(
          normalizeError(errorAdvanceRefArgConflict({ advanceRef: args.flags.advanceRef })),
        );
      }

      // `migrate` walks every contract space, so the header names the root they
      // all live under rather than the app subspace.
      const migrationsRelative = displayPath(migrationsDirFor(ctx.config), ctx.cwd);

      if (args.flags.dryRun) {
        const contract = await readRunContract(ctx.config, 'db migrate');
        if (!contract.ok) {
          return contract;
        }
        const { contractJson, contractPath } = contract.value;
        const dryRunInvocation = {
          ...cliInvocation(ctx, args.flags.db),
          rerunArgs: rerunFlags(args.flags),
        };
        const missingDb = refuseDryRunWithoutDatabase({
          config: ctx.config,
          invocation: dryRunInvocation,
          ...ifDefined('db', args.flags.db),
          ...ifDefined('to', args.flags.to),
        });
        if (missingDb) {
          return notOk(normalizeError(missingDb));
        }
        const unsupported = refuseTargetWithoutMigrations(ctx.config);
        if (unsupported !== undefined) {
          return notOk(unsupported);
        }
        const familyInstance = ctx.config.family.create(createControlStack(ctx.config));
        const deserialized = deserializeRunContract(familyInstance, contractJson, contractPath);
        if (!deserialized.ok) {
          return deserialized;
        }
        const planned = await executeMigrateShowPlan({
          config: ctx.config,
          cwd: ctx.cwd,
          invocation: dryRunInvocation,
          createClient,
          checkResolvedTarget: async (target) => {
            const toApply = await contractToApply({
              aggregate: target.aggregate,
              target: target.targetsEmittedContract
                ? undefined
                : { hash: target.targetHash, refName: target.targetRefName },
              appContract: deserialized.value,
              contractJson,
              contractPath,
              migrationsDir: migrationsDirFor(ctx.config),
              invocation: cliInvocation(ctx, args.flags.db),
            });
            if (!toApply.ok) {
              return toApply;
            }
            const plannedRef = refAdvancementDecision(
              args.flags,
              ctx.isCI,
              target.targetHash === EMPTY_CONTRACT_HASH,
            );
            const refusal = refAdvancementRefusal(plannedRef, () =>
              cliCommand(cliInvocation(ctx, args.flags.db), 'db migrate', [
                '--dry-run',
                ...rerunFlags({ ...args.flags, advanceRef: undefined, noAdvanceRef: true }),
              ]),
            );
            if (refusal !== undefined) {
              return notOk(normalizeError(refusal));
            }
            if (plannedRef.kind !== 'advance') {
              return ok(undefined);
            }
            return previewRefAdvancement({
              name: plannedRef.name,
              targetHash: target.targetHash,
              toApply: toApply.value,
              config: ctx.config,
              createClient,
            });
          },
          ...ifDefined('db', args.flags.db),
          ...ifDefined('to', args.flags.to),
          ...(args.flags.permitPolicyChange === true ? { permitPolicyChange: true } : {}),
        });
        if (!planned.ok) {
          return notOk(normalizeError(planned.failure));
        }
        const plan = planned.value;
        const paint = {
          colorize: true,
          glyphMode: 'unicode' as const,
          styler: createToneMigrationListStyler(),
          palette: TONE_MIGRATION_GRAPH_PALETTE,
        };
        const rendering = renderMigrateShowGraph(plan, paint);
        const document: MigrateShowDocument = {
          migrations: plan.migrations,
          summary: plan.summary,
        };
        const dbConnection = args.flags.db ?? ctx.config.db?.connection;
        const plannedRef = refAdvancementDecision(
          args.flags,
          ctx.isCI,
          plan.targetHash === EMPTY_CONTRACT_HASH,
        );
        const output = dbMigrateOutputOf({
          mode: 'plan',
          migrations: plan.migrations,
          perSpace: plan.perSpace,
          pathDecision: plan.pathDecision,
          advancedRef:
            plannedRef.kind === 'advance' ? { name: plannedRef.name, hash: plan.targetHash } : null,
          signaturesToRemove: plan.signaturesToRemove,
        });
        return ok(
          ctx.present(
            { data: output },
            showPresentations({
              invocation: cliInvocation(ctx, args.flags.db),
              configuredExtensionIds: configuredExtensionIdsOf(ctx.config.extensions),
              document,
              output,
              graph: rendering.graphOutput,
              runList: migrateShowRunListRows(plan.migrations, rendering, paint),
              migrationsDir: migrationsRelative,
              database:
                typeof dbConnection === 'string' ? maskConnectionUrl(dbConnection) : undefined,
              to: args.flags.to,
              signaturesToRemove: plan.signaturesToRemove,
            }),
          ),
        );
      }

      const storing = contractStoringOfConfig(ctx.config);
      if (!storing.ok) {
        return notOk(normalizeError(storing.failure));
      }
      const liveTarget = isLiveSignatureRef(args.flags.to);
      const startedAt = Date.now();
      const run = createRunRecord();
      const prepared = await prepareMigrationRun({
        config: ctx.config,
        cwd: ctx.cwd,
        db: args.flags.db,
        commandName: 'db migrate',
        createClient,
        retryCommand: retryCommandFor({
          commandName: 'db migrate',
          rerunArgs: rerunFlags(args.flags),
        }),
      });
      if (!prepared.ok) {
        return notOk(prepared.failure);
      }
      const { client, contractJson, contractPath, dbConnection, migrationsDir, refsDir } =
        prepared.value;

      const familyInstance = ctx.config.family.create(createControlStack(ctx.config));
      const deserialized = deserializeRunContract(familyInstance, contractJson, contractPath);
      if (!deserialized.ok) {
        return deserialized;
      }
      const appContract = deserialized.value;

      const loaded = await loadContractSpaceAggregateForCli({
        targetId: ctx.config.target.targetId,
        migrationsDir,
        appContract,
        extensions: ctx.config.extensions ?? [],
        deserializeContract: (json) => familyInstance.deserializeContract(json),
        ...ifDefined('verifySnapshotContent', snapshotVerifierFor(ctx.config)),
      });
      if (!loaded.ok) {
        return notOk(normalizeError(loaded.failure));
      }
      const aggregate = loaded.value;
      const integrityFailure = refuseContractSpaceIntegrity(
        aggregate,
        {
          declaredExtensions: toDeclaredExtensionsFromRaw(
            castAs<ReadonlyArray<unknown>>(ctx.config.extensions ?? []),
          ),
          checkContracts: true,
        },
        migrationsDir,
        configuredExtensionIdsOf(ctx.config.extensions),
      );
      if (integrityFailure) {
        return notOk(normalizeError(integrityFailure));
      }

      const offlineTarget = liveTarget
        ? undefined
        : resolveRequestedTarget(args.flags.to, {
            graph: aggregate.app.graph(),
            refs: aggregate.app.refs,
            contractHash: aggregate.app.contract().storage.storageHash,
            migrationDirResolution: migrationDirResolutionFor(ctx.config, ctx.cwd),
          });
      if (offlineTarget !== undefined && !offlineTarget.ok) {
        return notOk(offlineTarget.failure);
      }
      if (args.flags.permitPolicyChange === true && offlineTarget?.value.refName === undefined) {
        return notOk(
          normalizeError(
            errorPermitPolicyChangeNeedsRef({ command: 'db migrate', to: args.flags.to }),
          ),
        );
      }

      let document: MigrateDocument;
      const diagnostics: Diagnostic[] = [];
      try {
        await client.connect(dbConnection);
        const prismaContractSpace = await client.bringPrismaContractSpaceUpToDate(
          ifDefined('ledgerContracts', ctx.config.db?.ledgerContracts),
        );
        const prismaContractSpaceApplied = prismaContractSpace?.outcome === 'applied';
        if (prismaContractSpaceApplied) prismaContractSpaceAppliedReporter(ctx.report, run)();
        const appGraph = aggregate.app.graph();
        const signatures = await client.readAllSignatures();
        const appSignature = signatures.get(aggregate.app.spaceId) ?? null;

        const target: RequestedTarget =
          offlineTarget === undefined ? liveSignatureTarget(appSignature) : offlineTarget.value;

        const refEntry = target.entry;
        const permitPolicyChange = args.flags.permitPolicyChange === true;
        const inForce = databasePoliciesInForce(
          await client.readDatabaseConfig(),
          familyInstance.databaseConfigLocation,
        );
        const planned = await planEverySpace({
          aggregate,
          signatures,
          appTarget: {
            hash: refEntry?.hash ?? appContract.storage.storageHash,
            invariants: refEntry?.invariants,
            refName: target.refName,
          },
          storageNameOf: (operation) => familyInstance.storageNameOf(operation),
          accessChangesOf: (operations) => familyInstance.accessChangesOf(operations),
          migrationsDir,
          invocation: cliInvocation(ctx, args.flags.db),
          readLedger: (spaceId) => client.readLedger(spaceId),
          change: inForce.change,
        });
        if (!planned.ok) {
          return notOk(run.failure(normalizeError(planned.failure)));
        }
        if (
          refEntry !== undefined &&
          target.refName !== undefined &&
          refEntry.invariants.length > 0
        ) {
          const invariantRefusal = refuseUnknownInvariants({
            graph: appGraph,
            signatureInvariants: appSignature?.invariants ?? [],
            refInvariants: refEntry.invariants,
            refName: target.refName,
          });
          if (invariantRefusal) {
            return notOk(run.failure(normalizeError(invariantRefusal)));
          }
        }

        const toApply = await contractToApply({
          aggregate,
          target:
            args.flags.to !== undefined && refEntry !== undefined
              ? { hash: refEntry.hash, refName: target.refName }
              : undefined,
          appContract,
          contractJson,
          contractPath,
          migrationsDir,
          invocation: cliInvocation(ctx, args.flags.db),
        });
        if (!toApply.ok) {
          return notOk(run.failure(toApply.failure));
        }
        const { applyContract, snapshotContractJson, snapshotContractPath } = toApply.value;

        // The last thing before the apply: a snapshot the store does not hold yet is rendered
        // now, so a contract that cannot be snapshotted refuses the run before any migration
        // executes.
        const targetHash = refEntry?.hash ?? appContract.storage.storageHash;
        const decision = refAdvancementDecision(
          args.flags,
          ctx.isCI,
          targetHash === EMPTY_CONTRACT_HASH,
        );
        const rerunWith = (refFlags: { advanceRef?: string; noAdvanceRef?: boolean }) =>
          rerunFlags({
            ...args.flags,
            advanceRef: undefined,
            noAdvanceRef: undefined,
            ...refFlags,
          });
        const refusal = refAdvancementRefusal(decision, () =>
          cliCommand(
            cliInvocation(ctx, args.flags.db),
            'db migrate',
            rerunWith({ noAdvanceRef: true }),
          ),
        );
        if (refusal !== undefined) {
          return notOk(run.failure(normalizeError(refusal)));
        }
        let advancement: RefAdvancement | null = null;
        if (decision.kind === 'advance') {
          const prepared = await prepareRefAdvancement({
            name: decision.name,
            targetHash,
            migrationsDir,
            contractJson: snapshotContractJson,
            contractJsonPath: snapshotContractPath,
            config: ctx.config,
            client,
          });
          if (!prepared.ok) {
            return notOk(run.failure(normalizeError(prepared.failure)));
          }
          advancement = prepared.value;
        }

        /** A failed run may have recorded migrations, and then the database has left the contract that `db` names. */
        const afterFailure = async () => {
          if (decision.kind !== 'advance' || args.flags.advanceRef !== undefined) return;
          const hash = await appSignatureHash(client, aggregate.app.spaceId);
          if (
            hash === undefined ||
            hash === appSignature?.storageHash ||
            hash === EMPTY_CONTRACT_HASH
          ) {
            return;
          }
          const moved = await advanceRefAfterChange({
            decision,
            advancement:
              hash === targetHash
                ? advancement
                : { name: decision.name, snapshot: { kind: 'stored' } },
            hash,
            refsDir,
            migrationsDir,
            writePointer: writeRefPointer,
            command: 'db migrate',
            changed: 'Some migrations applied',
            invocation: cliInvocation(ctx, args.flags.db),
            rerunAdvancing: (name) => rerunWith({ advanceRef: name }),
          });
          for (const finding of moved.diagnostics) run.add(finding);
          if (moved.advancedRef !== null) {
            ctx.report({
              kind: 'message',
              severity: 'info',
              text: `Ref "${decision.name}" now names ${hash}, the contract the database is signed with after this run.`,
            });
          }
        };

        const applied = await client
          .migrate({
            ...ifDefined('ledgerContracts', ctx.config.db?.ledgerContracts),
            onUnrecordedSnapshot: unrecordedSnapshotWarning(run.add, 'db migrate', ctx.cwd),
            contract: applyContract,
            emittedContractHash: appContract.storage.storageHash,
            migrationsDir,
            invocation: {
              ...cliInvocation(ctx, args.flags.db),
              rerunArgs: rerunFlags(args.flags),
              ...ifDefined('targetArgument', args.flags.to),
              ...ifDefined('targetRef', target.refName),
              ...ifDefined('refToAdvance', decision.kind === 'advance' ? decision.name : undefined),
            },
            onProgress: controlProgressReporter(ctx.report),
            ...ifDefined('target', migrateTargetOf(target)),
            ...(permitPolicyChange ? { permitPolicyChange } : {}),
            prismaContractSpaceApplied,
          })
          .catch(async (error: unknown) => {
            await afterFailure();
            throw error;
          });
        if (!applied.ok) {
          await afterFailure();
          return notOk(run.failure(normalizeError(applied.failure)));
        }
        diagnostics.push(...run.diagnostics());
        const { value } = applied;

        const invocation = cliInvocation(ctx, args.flags.db);
        const refAfterChange = await advanceRefAfterChange({
          decision,
          advancement,
          hash: value.signature.storageHash,
          refsDir,
          migrationsDir,
          writePointer: writeRefPointer,
          command: 'db migrate',
          changed: 'Migrations applied',
          invocation,
          rerunAdvancing: (name) => rerunWith({ advanceRef: name }),
        });
        const { advancedRef } = refAfterChange;
        diagnostics.push(...refAfterChange.diagnostics);
        const staleDbRef = aggregate.app.refs[DEFAULT_ADVANCE_REF];
        if (
          decision.kind === 'none' &&
          decision.reason === 'empty-target' &&
          staleDbRef !== undefined
        ) {
          diagnostics.push(refNotAdvancedToEmptyDiagnostic(invocation, staleDbRef.hash));
        }

        document = { success: value, advancedRef };
      } catch (error) {
        return notOk(
          run.failure(
            normalizeError(
              errorFromCaught(error, (message) => `Unexpected error during migrate: ${message}`, {
                connection: typeof dbConnection === 'string' ? dbConnection : undefined,
              }),
            ),
          ),
        );
      } finally {
        await closeQuietly(client);
      }

      ctx.report({
        kind: 'message',
        severity: 'verbose',
        text: `Total time: ${Date.now() - startedAt}ms`,
      });

      const output = dbMigrateApplyOutputOf(document.success, document.advancedRef);
      return ok(
        ctx.present(
          { data: output, ...(diagnostics.length === 0 ? {} : { diagnostics }) },
          applyPresentations({
            configuredExtensionIds: configuredExtensionIdsOf(ctx.config.extensions),
            document,
            output,
            migrationsDir: migrationsRelative,
            database: prepared.value.database,
            to: args.flags.to,
            invocation: cliInvocation(ctx, args.flags.db),
          }),
        ),
      );
    },
  });
}
