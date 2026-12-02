import { ormConfigSection } from '@internal/config-loader';
import type { MigrationPlannerConflict } from '@internal/framework-components/control';
import { advanceRef } from '@internal/migration-tools/refs';
import { ifDefined } from '@internal/utils/defined';
import { isStructuredError } from '@internal/utils/structured-error';
import type { Block, Presentations } from '@prisma/cli-engine';
import { flag, noDataLines } from '@prisma/cli-engine';
import type { Diagnostic } from '@prisma/cli-engine/protocol';
import { notOk, ok } from '@prisma/cli-engine/protocol';
import { errorFromCaught } from '../../control-api/operations/caught-errors';
import type { RefPointerWriter } from '../../control-api/operations/ref-advancement';
import { prepareAppliedSnapshot } from '../../control-api/operations/storage-contract';
import type { CreateControlClient, DbInitSuccess } from '../../control-api/types';
import {
  CliStructuredError,
  errorAdvanceRefArgConflict,
  errorContractValidationFailed,
} from '../../utils/cli-errors';
import { closeQuietly } from '../../utils/command-helpers';
import { contractValidationMeta } from '../../utils/contract-validation-meta';
import type { MigrationCommandResult } from '../../utils/formatters/migrations';
import {
  type CliInvocation,
  cliCommand,
  cliInvocation,
  rerunFlags,
} from '../../utils/printed-command';
import { defineOrmCommand } from '../define-command';
import { advanceRefFlag, dbFlag, noAdvanceRefFlag, REF_ADVANCEMENT_HELP } from '../flags';
import { normalizeError } from '../normalize-error';
import { reportPrismaSpaceApplied } from '../prisma-space-report';
import { controlProgressReporter } from '../progress';
import { migrationResultBlocks, migrationResultNextActions } from './migration-blocks';
import { plannerWarningsCollector } from './planner-warnings';
import { prepareMigrationRun } from './prepare';
import { recordAppliedContract } from './record-applied-contract';
import {
  planOrApplyRefFields,
  refAdvancementDecision,
  refAdvancementOf,
  refAdvancementRefusal,
} from './ref-advancement';
import { unrecordedSnapshotWarning } from './unrecorded-snapshots';

function initPresentations(inputs: {
  readonly document: MigrationCommandResult;
  /** Where the CLI ran and the `--config` it was given, which printed commands repeat. */
  readonly invocation: CliInvocation;
  readonly contractPath: string;
  readonly database: string | undefined;
  readonly dryRun: boolean;
  /** The ref flags the run was given, which the apply it suggests repeats. */
  readonly refFlags: readonly string[];
}): Presentations {
  const { document, database, dryRun } = inputs;
  return {
    stdout: noDataLines(
      'Data lines are not defined: this command applies a plan, not migrations, so the db migrate fields do not fit. --json carries the plan and what ran.',
    ),
    human: (): readonly Block[] => [
      {
        kind: 'fields',
        rail: true,
        rows: [
          { label: 'contract', value: inputs.contractPath },
          ...(database === undefined ? [] : [{ label: 'database', value: database }]),
          ...(dryRun ? [{ label: 'mode', value: 'dry run' }] : []),
        ],
      },
      ...migrationResultBlocks(document, inputs.invocation, undefined),
    ],
    json: () => document,
    next: () =>
      migrationResultNextActions(
        document,
        inputs.invocation,
        cliCommand(inputs.invocation, 'db init', inputs.refFlags),
      ),
  };
}

function initDocument(inputs: {
  readonly mode: 'plan' | 'apply';
  readonly value: DbInitSuccess;
  readonly targetId: string;
  readonly advancedRef: { readonly name: string; readonly hash: string } | null;
  readonly plannedAdvanceRef: { readonly name: string; readonly hash: string } | null;
  readonly startedAt: number;
  readonly plannerWarnings: readonly MigrationPlannerConflict[];
}): MigrationCommandResult {
  const { value } = inputs;
  return {
    ok: true,
    mode: inputs.mode,
    plan: {
      targetId: inputs.targetId,
      destination: {
        storageHash: value.destination.storageHash,
        ...ifDefined('profileHash', value.destination.profileHash),
      },
      operations: value.plan.operations.map((operation) => ({
        id: operation.id,
        label: operation.label,
        operationClass: operation.operationClass,
      })),
      ...ifDefined('preview', value.plan.preview),
    },
    ...(value.execution === undefined
      ? {}
      : {
          execution: {
            operationsPlanned: value.execution.operationsPlanned,
            operationsExecuted: value.execution.operationsExecuted,
          },
        }),
    ...(value.signature === undefined
      ? {}
      : {
          signature: {
            storageHash: value.signature.storageHash,
            ...ifDefined('profileHash', value.signature.profileHash),
          },
        }),
    ...ifDefined('perSpace', value.perSpace),
    advancedRef: inputs.advancedRef,
    plannedAdvanceRef: inputs.plannedAdvanceRef,
    ...(inputs.plannerWarnings.length > 0 ? { plannerWarnings: inputs.plannerWarnings } : {}),
    summary: value.summary,
    timings: { total: Date.now() - inputs.startedAt },
  };
}

export function createDbInitCommand(
  createClient: CreateControlClient,
  writeRefPointer: RefPointerWriter = advanceRef,
) {
  return defineOrmCommand({
    help: {
      summary: 'Bootstrap a database to match the current contract and sign it',
      description:
        'Creates everything the emitted contract declares and the database does not\n' +
        'have yet, using additive operations only. Structures already in place and\n' +
        'compatible are left alone, a conflict that would need a destructive change\n' +
        'stops the run, and the database is signed with the contract it now matches.\n' +
        'Use --dry-run to see the operations without applying them.\n' +
        REF_ADVANCEMENT_HELP,
      examples: [
        'db init',
        'db init --db $DATABASE_URL',
        'db init --dry-run',
        'db init --no-advance-ref',
        'db init --advance-ref production',
      ],
    },
    args: {
      flags: {
        db: dbFlag,
        dryRun: flag.boolean({ brief: 'Preview the planned operations without applying them' }),
        advanceRef: advanceRefFlag,
        noAdvanceRef: noAdvanceRefFlag,
      },
    },
    needs: { config: ormConfigSection },
    handler: async (args, ctx) => {
      if (args.flags.noAdvanceRef && args.flags.advanceRef !== undefined) {
        return notOk(
          normalizeError(errorAdvanceRefArgConflict({ advanceRef: args.flags.advanceRef })),
        );
      }
      const startedAt = Date.now();
      const prepared = await prepareMigrationRun({
        config: ctx.config,
        cwd: ctx.cwd,
        db: args.flags.db,
        commandName: 'db init',
        createClient,
      });
      if (!prepared.ok) {
        return notOk(prepared.failure);
      }
      const { client, contractJson, contractPath, dbConnection, migrationsDir, refsDir } =
        prepared.value;

      const decision = refAdvancementDecision(args.flags, ctx.isCI, false);
      const rerunWith = (refFlags: { advanceRef?: string; noAdvanceRef?: boolean }) =>
        rerunFlags({
          to: undefined,
          advanceRef: undefined,
          noAdvanceRef: undefined,
          permitPolicyChange: undefined,
          ...refFlags,
        });
      const refusal = refAdvancementRefusal(decision, () =>
        cliCommand(cliInvocation(ctx, args.flags.db), 'db init', rerunWith({ noAdvanceRef: true })),
      );
      if (refusal !== undefined) {
        return notOk(normalizeError(refusal));
      }
      const preflight = await prepareAppliedSnapshot({
        contractJson,
        contractJsonPath: contractPath,
        config: ctx.config,
        client,
      });
      if (!preflight.ok) {
        return notOk(normalizeError(preflight.failure));
      }
      const snapshotIR = preflight.value;
      const advancement = refAdvancementOf(decision, snapshotIR);

      const mode = args.flags.dryRun ? 'plan' : 'apply';
      let document: MigrationCommandResult;
      let diagnostics: readonly Diagnostic[] = [];
      let snapshotDiagnostics: readonly Diagnostic[] = [];
      try {
        await client.connect(dbConnection);

        const plannerWarnings = plannerWarningsCollector(ctx.report);
        const result = await client.dbInit({
          onUnrecordedSnapshot: unrecordedSnapshotWarning(ctx.report, 'db init', ctx.cwd),
          contract: contractJson,
          mode,
          migrationsDir,
          invocation: cliInvocation(ctx, args.flags.db),
          onPlannerWarnings: plannerWarnings.onPlannerWarnings,
          onPrismaSpaceApplied: () => reportPrismaSpaceApplied(ctx.report),
          onProgress: controlProgressReporter(ctx.report),
        });
        if (!result.ok) {
          plannerWarnings.reportCollected();
          return notOk(normalizeError(result.failure));
        }

        if (result.value.mode === 'apply') {
          const appliedHash =
            result.value.signature?.storageHash ?? result.value.destination.storageHash;
          const recorded = await recordAppliedContract(
            {
              config: ctx.config,
              migrationsDir,
              hash: appliedHash,
              contractIR: snapshotIR,
              answered: false,
            },
            {
              command: 'db init',
              changed: 'Database initialized',
              rerun: cliCommand(
                cliInvocation(ctx, args.flags.db),
                'db init',
                rerunFlags({ ...args.flags, to: undefined, permitPolicyChange: undefined }),
              ),
              answer: undefined,
            },
          );
          if (recorded.kind === 'not-written') {
            snapshotDiagnostics = [recorded.diagnostic];
          } else if (recorded.warning !== undefined) {
            ctx.report({ kind: 'message', severity: 'warn', text: recorded.warning });
          }
        }
        const refs = await planOrApplyRefFields(
          {
            mode,
            destinationHash: result.value.destination.storageHash,
            signatureHash: result.value.signature?.storageHash,
          },
          {
            decision,
            advancement,
            refsDir,
            migrationsDir,
            writePointer: writeRefPointer,
            command: 'db init',
            changed: 'Database initialized',
            invocation: cliInvocation(ctx, args.flags.db),
            rerunAdvancing: (name) => rerunWith({ advanceRef: name }),
          },
        );
        diagnostics = [...snapshotDiagnostics, ...refs.diagnostics];

        document = initDocument({
          mode,
          value: result.value,
          targetId: ctx.config.target.targetId,
          advancedRef: refs.advancedRef,
          plannedAdvanceRef: refs.plannedAdvanceRef,
          startedAt,
          plannerWarnings: plannerWarnings.collected(),
        });
      } catch (error) {
        if (
          !CliStructuredError.is(error) &&
          isStructuredError(error) &&
          error.code === 'CONTRACT.VALIDATION_FAILED'
        ) {
          return notOk(
            normalizeError(
              errorContractValidationFailed(`Contract validation failed: ${error.message}`, {
                where: { path: contractPath },
                meta: contractValidationMeta(error),
              }),
            ),
          );
        }
        return notOk(
          normalizeError(
            errorFromCaught(error, (message) => `Unexpected error during db init: ${message}`, {
              connection: typeof dbConnection === 'string' ? dbConnection : undefined,
            }),
          ),
        );
      } finally {
        await closeQuietly(client);
      }

      ctx.report({
        kind: 'message',
        severity: 'verbose',
        text: `Total time: ${document.timings.total}ms`,
      });

      return ok(
        ctx.present(
          { data: document, ...(diagnostics.length === 0 ? {} : { diagnostics }) },
          initPresentations({
            document,
            invocation: cliInvocation(ctx, args.flags.db),
            contractPath: prepared.value.contractDisplayPath,
            database: prepared.value.database,
            dryRun: args.flags.dryRun,
            refFlags: rerunWith({
              ...ifDefined('advanceRef', args.flags.advanceRef),
              ...ifDefined('noAdvanceRef', args.flags.noAdvanceRef),
            }),
          }),
        ),
      );
    },
  });
}
