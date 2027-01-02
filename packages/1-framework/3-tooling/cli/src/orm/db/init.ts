import { ormConfigSection } from '@internal/config-loader';
import { advanceRef } from '@internal/migration-tools/ref-files';
import { ifDefined } from '@internal/utils/defined';
import { isStructuredError } from '@internal/utils/structured-error';
import type { Block, Presentations } from '@prisma/cli-engine';
import { flag, noDataLines } from '@prisma/cli-engine';
import type { Diagnostic } from '@prisma/cli-engine/protocol';
import { notOk, ok } from '@prisma/cli-engine/protocol';
import { errorFromCaught } from '../../control-api/operations/caught-errors';
import { contractStoringOfConfig } from '../../control-api/operations/contract-storing';
import type { RefPointerWriter } from '../../control-api/operations/ref-advancement';
import type { CreateControlClient, DbInitSuccess } from '../../control-api/types';
import {
  CliStructuredError,
  errorAdvanceRefArgConflict,
  errorContractValidationFailed,
} from '../../utils/cli-errors';
import { closeQuietly } from '../../utils/command-helpers';
import { contractValidationMeta } from '../../utils/contract-validation-meta';
import type { MigrationCommandResult } from '../../utils/formatters/migrations';
import { configuredExtensionIdsOf } from '../../utils/leftover-extension';
import {
  type CliInvocation,
  cliCommand,
  cliInvocation,
  rerunFlags,
} from '../../utils/printed-command';
import { defineOrmCommand } from '../define-command';
import { advanceRefFlag, dbFlag, noAdvanceRefFlag, REF_ADVANCEMENT_HELP } from '../flags';
import { normalizeError } from '../normalize-error';
import { type DbUpdateOutput, dbRunOutputOf } from '../output/db';
import { outputSchemaSpecifier } from '../output/schema-files';
import { targetOf } from '../output/shapes';
import { prismaContractSpaceAppliedReporter } from '../prisma-contract-space-report';
import { controlProgressReporter } from '../progress';
import { migrationResultBlocks, migrationResultNextActions } from './migration-blocks';
import { prepareMigrationRun, storageHashOf } from './prepare';
import {
  planOrApplyRefFields,
  prepareRefAdvancement,
  type RefAdvancement,
  refAdvancementDecision,
  refAdvancementRefusal,
} from './ref-advancement';
import { createRunRecord } from './run-record';
import {
  readStorageHashMismatch,
  type StorageHashMismatch,
  signedWithAnotherContractWarning,
} from './signed-with-another-contract';
import { unrecordedSnapshotWarning } from './unrecorded-snapshots';

function initPresentations(inputs: {
  readonly document: MigrationCommandResult;
  readonly output: DbUpdateOutput;
  /** Where the CLI ran and the `--config` it was given, which printed commands repeat. */
  readonly invocation: CliInvocation;
  readonly contractPath: string;
  readonly database: string | undefined;
  readonly dryRun: boolean;
  /** The ref flags the run was given, which the apply it suggests repeats. */
  readonly refFlags: readonly string[];
  readonly configuredExtensionIds: ReadonlySet<string>;
  /** Whether the database is signed with another contract than the given one. If so, a dry run does not suggest `db init` to apply its plan, because the warning advises against it. */
  readonly signedWithAnotherContract: boolean;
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
      ...migrationResultBlocks(
        document,
        inputs.invocation,
        undefined,
        inputs.configuredExtensionIds,
      ),
    ],
    json: () => inputs.output,
    next: () =>
      dryRun && inputs.signedWithAnotherContract
        ? []
        : migrationResultNextActions(
            document,
            inputs.invocation,
            cliCommand(inputs.invocation, 'db init', inputs.refFlags),
          ),
  };
}

function initDocument(inputs: {
  readonly mode: 'plan' | 'apply';
  readonly value: DbInitSuccess;
  readonly advancedRef: { readonly name: string; readonly hash: string } | null;
  readonly plannedAdvanceRef: { readonly name: string; readonly hash: string } | null;
}): MigrationCommandResult {
  const { value } = inputs;
  return {
    mode: inputs.mode,
    plan: {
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
    ...ifDefined('removedSignatures', value.removedSignatures),
    ...ifDefined('signaturesNotRemoved', value.signaturesNotRemoved),
    ...ifDefined('signaturesToRemove', value.signaturesToRemove),
    advancedRef: inputs.advancedRef,
    plannedAdvanceRef: inputs.plannedAdvanceRef,
    summary: value.summary,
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
        'compatible are left alone, a conflict that needs anything beyond adding\n' +
        'stops the run, and the database is signed with the contract it now matches.\n' +
        'After a change of the contract, use db update or a migration instead.\n' +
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
    outputSchema: outputSchemaSpecifier('db init'),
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
      const storing = contractStoringOfConfig(ctx.config);
      if (!storing.ok) {
        return notOk(normalizeError(storing.failure));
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
      const refFlags = rerunWith({
        ...ifDefined('advanceRef', args.flags.advanceRef),
        ...ifDefined('noAdvanceRef', args.flags.noAdvanceRef),
      });
      const refusal = refAdvancementRefusal(decision, () =>
        cliCommand(cliInvocation(ctx, args.flags.db), 'db init', rerunWith({ noAdvanceRef: true })),
      );
      if (refusal !== undefined) {
        return notOk(normalizeError(refusal));
      }
      let advancement: RefAdvancement | null = null;
      if (decision.kind === 'advance') {
        const ready = await prepareRefAdvancement({
          name: decision.name,
          targetHash: storageHashOf(contractJson),
          migrationsDir,
          contractJson,
          contractJsonPath: contractPath,
          config: ctx.config,
          client,
        });
        if (!ready.ok) {
          return notOk(normalizeError(ready.failure));
        }
        advancement = ready.value;
      }

      const mode = args.flags.dryRun ? 'plan' : 'apply';
      let document: MigrationCommandResult;
      let diagnostics: readonly Diagnostic[] = [];
      let mismatch: StorageHashMismatch | undefined;
      const run = createRunRecord();
      const failedWithFindings = (error: unknown) => run.failure(normalizeError(error));
      try {
        await client.connect(dbConnection);
        mismatch = await readStorageHashMismatch(client, storageHashOf(contractJson));

        const result = await client.dbInit({
          ...ifDefined('ledgerContracts', ctx.config.db?.ledgerContracts),
          onUnrecordedSnapshot: unrecordedSnapshotWarning(run.add, 'db init', ctx.cwd),
          contract: contractJson,
          mode,
          migrationsDir,
          invocation: {
            ...cliInvocation(ctx, args.flags.db),
            rerunArgs: refFlags,
            ...ifDefined('refToAdvance', decision.kind === 'advance' ? decision.name : undefined),
          },
          onPlannerWarnings: run.onPlannerWarnings(ctx.config.target.targetId),
          onPrismaContractSpaceApplied: prismaContractSpaceAppliedReporter(ctx.report, run),
          onProgress: controlProgressReporter(ctx.report),
        });
        if (!result.ok) {
          return notOk(run.failure(normalizeError(result.failure)));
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
        diagnostics = [
          ...(mismatch === undefined
            ? []
            : [
                signedWithAnotherContractWarning(mismatch, mode, cliInvocation(ctx, args.flags.db)),
              ]),
          ...run.diagnostics(),
          ...refs.diagnostics,
        ];

        document = initDocument({
          mode,
          value: result.value,
          advancedRef: refs.advancedRef,
          plannedAdvanceRef: refs.plannedAdvanceRef,
        });
      } catch (error) {
        if (
          !CliStructuredError.is(error) &&
          isStructuredError(error) &&
          error.code === 'CONTRACT.VALIDATION_FAILED'
        ) {
          return notOk(
            failedWithFindings(
              errorContractValidationFailed(`Contract validation failed: ${error.message}`, {
                where: { path: contractPath },
                meta: contractValidationMeta(error),
              }),
            ),
          );
        }
        return notOk(
          failedWithFindings(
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
        text: `Total time: ${Date.now() - startedAt}ms`,
      });

      const output = dbRunOutputOf(
        document,
        targetOf({ familyId: ctx.config.family.familyId, targetId: ctx.config.target.targetId }),
      );
      return ok(
        ctx.present(
          { data: output, ...(diagnostics.length === 0 ? {} : { diagnostics }) },
          initPresentations({
            configuredExtensionIds: configuredExtensionIdsOf(ctx.config.extensions),
            document,
            output,
            invocation: cliInvocation(ctx, args.flags.db),
            contractPath: prepared.value.contractDisplayPath,
            database: prepared.value.database,
            dryRun: args.flags.dryRun,
            refFlags,
            signedWithAnotherContract: mismatch !== undefined,
          }),
        ),
      );
    },
  });
}
