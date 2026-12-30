import { ormConfigSection } from '@internal/config-loader';
import { APP_SPACE_ID, migrationSubjectJson } from '@internal/framework-components/control';
import { MigrationToolsError } from '@internal/migration-tools/errors';
import { reconstructGraph } from '@internal/migration-tools/migration-graph';
import {
  readMigrationPackage,
  readMigrationsDir,
} from '@internal/migration-tools/migration-reading';
import { advanceRef, readRefs } from '@internal/migration-tools/ref-files';
import { spaceMigrationDirectory, spaceRefsDirectory } from '@internal/migration-tools/spaces';
import { ifDefined } from '@internal/utils/defined';
import { isStructuredError } from '@internal/utils/structured-error';
import type { Block, Presentations } from '@prisma/cli-engine';
import { flag, noDataLines } from '@prisma/cli-engine';
import {
  type Diagnostic,
  CliStructuredError as EngineStructuredError,
  notOk,
  ok,
} from '@prisma/cli-engine/protocol';
import { dirname, join, relative } from 'pathe';
import { errorFromCaught } from '../../control-api/operations/caught-errors';
import {
  type ResolveContractRefToSnapshotSuccess,
  resolveContractRefToSnapshot,
} from '../../control-api/operations/contract-snapshot-resolution';
import { contractStoringOfConfig } from '../../control-api/operations/contract-storing';
import {
  type DatabasePosition,
  databasePositionOf,
  type MigrationPlanArguments,
  migrationPlanArguments,
  migrationPlanChoice,
  migrationPlanForDatabase,
  migrationPlanTo,
  type PlanEnd,
  type PlanSpace,
} from '../../control-api/operations/plan-arguments';
import type { RefPointerWriter } from '../../control-api/operations/ref-advancement';
import { retryCommandFor } from '../../control-api/operations/ref-resolution';
import { matchConsents } from '../../control-api/statements/plan-questions';
import { renamedAndDeleted } from '../../control-api/statements/resolve-statements';
import { statementFlag } from '../../control-api/statements/statement-flag';
import { isStatementVerb, type StatementText } from '../../control-api/statements/statement-text';
import type {
  AskedDataLoss,
  AskedSubject,
  CreateControlClient,
  DbUpdateSuccess,
} from '../../control-api/types';
import {
  CliStructuredError,
  errorAdvanceRefArgConflict,
  errorContractValidationFailed,
  errorStatementNeedsMigrationFile,
} from '../../utils/cli-errors';
import { closeQuietly, migrationDirResolutionFor } from '../../utils/command-helpers';
import { RECORDED_CONTRACT_REF_FORMS } from '../../utils/contract-ref-forms';
import { contractValidationMeta } from '../../utils/contract-validation-meta';
import type {
  MigrationCommandResult,
  RemovedNamespaceJson,
} from '../../utils/formatters/migrations';
import { configuredExtensionIdsOf } from '../../utils/leftover-extension';
import { snapshotRewriteAt } from '../../utils/next-actions';
import { errorPermitPolicyChangeNeedsRef } from '../../utils/policy-errors';
import {
  type CliInvocation,
  cliCommand,
  cliInvocation,
  dbUpdateRerun,
  rerunFlags,
} from '../../utils/printed-command';
import { defineOrmCommand } from '../define-command';
import {
  advanceRefFlag,
  dbFlag,
  noAdvanceRefFlag,
  permitPolicyChangeFlag,
  REF_ADVANCEMENT_HELP,
} from '../flags';
import { displayPath, migrationsDirFor } from '../migration/paths';
import { normalizeError } from '../normalize-error';
import { type DbUpdateOutput, dbRunOutputOf } from '../output/db';
import { outputSchemaSpecifier } from '../output/schema-files';
import { targetOf } from '../output/shapes';
import { promptPlanQuestions } from '../plan-question-prompt';
import { prismaContractSpaceAppliedReporter } from '../prisma-contract-space-report';
import { controlProgressReporter } from '../progress';
import { dbUpdateStatementVerbs } from '../statement-verbs';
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
import { unrecordedSnapshotWarning } from './unrecorded-snapshots';

function updatePresentations(inputs: {
  readonly document: MigrationCommandResult;
  readonly output: DbUpdateOutput;
  /** Where the CLI ran and the `--config`, `--db` and other flags it was given, which printed commands repeat. */
  readonly invocation: CliInvocation;
  /** The `migration plan` that takes the database, as it was before the run, where the run went. */
  readonly migrationPlan: MigrationPlanArguments | undefined;
  readonly contractPath: string;
  readonly database: string | undefined;
  readonly to: string | undefined;
  readonly dryRun: boolean;
  readonly statements: readonly StatementText[];
  readonly configuredExtensionIds: ReadonlySet<string>;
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
          ...(inputs.to === undefined ? [] : [{ label: 'to', value: inputs.to }]),
          ...(dryRun ? [{ label: 'mode', value: 'dry run' }] : []),
        ],
      },
      ...migrationResultBlocks(
        document,
        inputs.invocation,
        inputs.migrationPlan,
        inputs.configuredExtensionIds,
      ),
    ],
    json: () => inputs.output,
    next: () =>
      migrationResultNextActions(
        document,
        inputs.invocation,
        dbUpdateRerun(inputs.invocation, inputs.statements.map(statementFlag)),
      ),
  };
}

/**
 * Whether a flag the run was given answers each entry's question: a `--delete` answers every loss
 * of its subject, or of every subject in the namespace it names, and an `--allow` one operation, in
 * order.
 */
function answeredByFlags(
  entries: readonly AskedSubject[],
  verb: 'delete' | 'allow',
  given: readonly StatementText[],
): readonly (ConsentStatement | undefined)[] {
  const matched = matchConsents(
    verb,
    entries.map(({ text, removedNamespace }) => ({ text, removedNamespace })),
    given.filter((statement) => statement.verb === verb).map(({ text }) => text),
  );
  return entries.map((_, index) => {
    const text = matched.answered.get(index);
    return text === undefined ? undefined : { verb, text };
  });
}

interface ConsentStatement {
  readonly verb: 'delete' | 'allow';
  readonly text: string;
}

/** An entry a dry run lists: answered by a flag, or by a data protection setting that permits it. */
function subjectEntryJson(
  entry: AskedSubject,
  answeredBy: ConsentStatement | undefined,
  permitted: boolean,
) {
  return {
    operationIndex: entry.operationIndex,
    subject: migrationSubjectJson(entry.subject),
    text: entry.text,
    answered: permitted || answeredBy !== undefined,
    ...ifDefined('answeredBy', answeredBy),
    ...ifDefined('removedNamespace', entry.removedNamespace),
  };
}

/** The namespaces the plan removes, each with the `--delete` of it that answers its questions, if one does. */
function removedNamespacesJson(
  value: DbUpdateSuccess,
  given: readonly StatementText[],
): readonly RemovedNamespaceJson[] {
  const answered = answeredByFlags(value.dataLoss, 'delete', given);
  return (value.namespaces?.removed ?? []).map((namespaceId) => ({
    namespaceId,
    ...ifDefined(
      'answeredBy',
      answered.some((statement) => statement?.text === namespaceId)
        ? { verb: 'delete' as const, text: namespaceId }
        : undefined,
    ),
  }));
}

/** The data-loss entries a dry run lists, each with how it loses data and whether a flag answers it. */
function dataLossEntriesJson(
  entries: readonly AskedDataLoss[],
  given: readonly StatementText[],
  permitted: boolean,
) {
  const answered = answeredByFlags(entries, 'delete', given);
  return entries.map((entry, index) => ({
    ...subjectEntryJson(entry, answered[index], permitted),
    ...ifDefined('loss', entry.loss),
  }));
}

/** The access entries a dry run lists, each marked answered when an `--allow` it was given answers it. */
function accessEntriesJson(
  entries: readonly AskedSubject[],
  given: readonly StatementText[],
  permitted: boolean,
) {
  const answered = answeredByFlags(entries, 'allow', given);
  return entries.map((entry, index) => subjectEntryJson(entry, answered[index], permitted));
}

function updateDocument(inputs: {
  readonly mode: 'plan' | 'apply';
  readonly value: DbUpdateSuccess;
  readonly advancedRef: { readonly name: string; readonly hash: string } | null;
  readonly plannedAdvanceRef: { readonly name: string; readonly hash: string } | null;
  /** The statements the run was given, which a dry run's questions are marked answered by. */
  readonly statements: readonly StatementText[];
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
    ...ifDefined('changedStorageEntities', value.changedStorageEntities),
    ...ifDefined('databasePoliciesUpdated', value.databasePoliciesUpdated),
    ...ifDefined('permitted', value.permitted),
    appliedStatements: value.appliedStatements,
    temporaryValues: value.temporaryValues,
    ...(inputs.mode === 'plan'
      ? {
          dataLoss: dataLossEntriesJson(
            value.dataLoss,
            inputs.statements,
            value.permitted?.includes('dataLoss') === true,
          ),
          accessChanges: accessEntriesJson(
            value.accessChanges,
            inputs.statements,
            value.permitted?.includes('accessWidening') === true,
          ),
          removedNamespaces: removedNamespacesJson(value, inputs.statements),
          addedNamespaces: value.namespaces?.added ?? [],
        }
      : {}),
    advancedRef: inputs.advancedRef,
    plannedAdvanceRef: inputs.plannedAdvanceRef,
    summary: value.summary,
  };
}

/** The delete and allow values the engine still holds for the questions, read without taking them. */
function unansweredConsents(statements: {
  readonly values: () => readonly { readonly verb: string; readonly text: string }[];
}): readonly StatementText[] {
  return statements
    .values()
    .flatMap(({ verb, text }) => (verb === 'delete' || verb === 'allow' ? [{ verb, text }] : []));
}

export function createDbUpdateCommand(
  createClient: CreateControlClient,
  writeRefPointer: RefPointerWriter = advanceRef,
) {
  return defineOrmCommand({
    help: {
      summary: 'Update your database schema to match your contract',
      description:
        'Compares the database to the emitted contract and applies the changes that\n' +
        'close the gap, whether or not the database was bootstrapped with `db init`.\n' +
        'Before it applies an operation that would lose data, it asks what the\n' +
        'operation means: --rename keeps the data under a new name, --delete lets it\n' +
        "go. Before it changes who can read or write a model's data, it asks for\n" +
        '--allow. Where the data protection policy of the database permits the\n' +
        'change, it asks nothing and deletes what no flag keeps, so pass --rename\n' +
        'for everything that was renamed. Where nobody can answer, it refuses and\n' +
        'lists every question. Use --dry-run to see the operations and the questions\n' +
        'without applying anything.\n' +
        REF_ADVANCEMENT_HELP,
      examples: [
        'db update',
        'db update --dry-run',
        'db update --delete Legacy',
        'db update --rename Profile:User --allow User',
        'db update --to production',
        'db update --no-advance-ref',
      ],
    },
    outputSchema: outputSchemaSpecifier('db update'),
    args: {
      flags: {
        db: dbFlag,
        dryRun: flag.boolean({ brief: 'Preview the planned operations without applying them' }),
        to: flag.string({
          brief: `Contract to update to (${RECORDED_CONTRACT_REF_FORMS})`,
          placeholder: 'contract',
        }),
        advanceRef: advanceRefFlag,
        noAdvanceRef: noAdvanceRefFlag,
        permitPolicyChange: permitPolicyChangeFlag,
      },
    },
    statements: dbUpdateStatementVerbs,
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
      const given = ctx.statements
        .values()
        .flatMap(({ verb, text }) => (isStatementVerb(verb) ? [{ verb, text }] : []));
      const contradicted = renamedAndDeleted(given);
      if (contradicted !== undefined) return notOk(normalizeError(contradicted));
      const fieldStatements = (['convert', 'backfill'] as const).flatMap((verb) =>
        ctx.statements.take(verb).map(({ text }) => ({ verb, text })),
      );
      const cannotBeVariantConverts = fieldStatements.filter(
        ({ verb, text }) => verb === 'backfill' || text.split('.').length === 3,
      );
      let destination: ResolveContractRefToSnapshotSuccess | undefined;
      if (args.flags.to !== undefined) {
        const resolved = await resolveContractRefToSnapshot({
          config: ctx.config,
          migrationsDir: migrationsDirFor(ctx.config),
          migrationDirResolution: migrationDirResolutionFor(ctx.config, ctx.cwd),
          refInput: args.flags.to,
          argument: '--to',
          fallbackToEmitted: false,
        });
        if (!resolved.ok) {
          return notOk(normalizeError(resolved.failure));
        }
        destination = resolved.value;
      }
      if (cannotBeVariantConverts.length > 0) {
        const migrationPlan = await migrationPlanIfReachable(
          {
            config: ctx.config,
            cwd: ctx.cwd,
            db: args.flags.db,
            commandName: 'db update',
            createClient,
          },
          destination,
          cliInvocation(ctx, args.flags.db),
        );
        return notOk(
          normalizeError(
            errorStatementNeedsMigrationFile(
              given,
              cannotBeVariantConverts,
              {
                ...cliInvocation(ctx, args.flags.db),
                rerunArgs: rerunFlags(args.flags),
              },
              migrationPlan,
            ),
          ),
        );
      }
      const planned = [
        ...ctx.statements.take('rename').map(({ text }) => ({ verb: 'rename' as const, text })),
        ...fieldStatements,
      ];
      // A dry run asks nothing, so it takes the delete and allow values and the control API
      // checks each against the subjects an apply would ask about.
      const previewConsents = args.flags.dryRun
        ? [
            ...ctx.statements.take('delete').map(({ text }) => ({ verb: 'delete' as const, text })),
            ...ctx.statements.take('allow').map(({ text }) => ({ verb: 'allow' as const, text })),
          ]
        : [];
      if (args.flags.permitPolicyChange === true && destination?.ref === undefined) {
        return notOk(
          normalizeError(
            errorPermitPolicyChangeNeedsRef({ command: 'db update', to: args.flags.to }),
          ),
        );
      }

      const prepared = await prepareMigrationRun({
        config: ctx.config,
        cwd: ctx.cwd,
        db: args.flags.db,
        commandName: 'db update',
        createClient,
        retryCommand: () =>
          retryCommandFor({
            invocation: ctx,
            commandName: args.flags.dryRun ? 'db update --dry-run' : 'db update',
            rerunArgs: [
              ...rerunFlags(args.flags),
              ...[...planned, ...previewConsents, ...unansweredConsents(ctx.statements)].map(
                statementFlag,
              ),
            ],
          }),
      });
      if (!prepared.ok) {
        return notOk(prepared.failure);
      }
      const { client, contractPath, dbConnection, migrationsDir, refsDir } = prepared.value;
      const contractJson = destination?.contractJson ?? prepared.value.contractJson;
      const snapshotContractPath = destination?.contractJsonPath ?? contractPath;
      const destinationRewrite =
        destination?.source === 'snapshot' &&
        destination.hash === storageHashOf(prepared.value.contractJson)
          ? snapshotRewriteAt(
              {
                spaceId: APP_SPACE_ID,
                reachedByMigration: true,
              },
              relative(process.cwd(), dirname(destination.contractJsonPath)),
              cliInvocation(ctx, args.flags.db),
            )
          : undefined;

      const decision = refAdvancementDecision(args.flags, ctx.isCI, false);
      const rerunWith = (refFlags: { advanceRef?: string; noAdvanceRef?: boolean }) =>
        rerunFlags({ ...args.flags, advanceRef: undefined, noAdvanceRef: undefined, ...refFlags });
      const refusal = refAdvancementRefusal(decision, () =>
        cliCommand(
          cliInvocation(ctx, args.flags.db),
          'db update',
          rerunWith({ noAdvanceRef: true }),
        ),
      );
      if (refusal !== undefined) {
        return notOk(normalizeError(refusal));
      }
      let advancement: RefAdvancement | null = null;
      if (decision.kind === 'advance') {
        const ready = await prepareRefAdvancement({
          name: decision.name,
          targetHash: destination?.hash ?? storageHashOf(prepared.value.contractJson),
          migrationsDir,
          contractJson,
          contractJsonPath: snapshotContractPath,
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
      let migrationPlan: MigrationPlanArguments | undefined;
      let diagnostics: readonly Diagnostic[] = [];
      const run = createRunRecord();
      const failedWithFindings = (error: unknown) => run.failure(normalizeError(error));
      try {
        await client.connect(dbConnection);

        const statementArgs = [
          ...planned,
          ...previewConsents,
          ...unansweredConsents(ctx.statements),
        ].map(statementFlag);
        const result = await client.dbUpdate({
          ...ifDefined('ledgerContracts', ctx.config.db?.ledgerContracts),
          onUnrecordedSnapshot: unrecordedSnapshotWarning(run.add, 'db update', ctx.cwd),
          contract: contractJson,
          mode,
          migrationsDir,
          statements: [...planned, ...previewConsents],
          ...ifDefined('ref', destination?.ref),
          ...(args.flags.permitPolicyChange === true ? { permitPolicyChange: true } : {}),
          answerQuestions: promptPlanQuestions(ctx.prompt, ctx.statements),
          invocation: {
            ...cliInvocation(ctx, args.flags.db),
            rerunArgs: rerunFlags(args.flags),
            statementArgs,
            ...ifDefined('targetArgument', args.flags.to),
            ...ifDefined('targetRef', destination?.ref?.name),
            ...ifDefined('refToAdvance', decision.kind === 'advance' ? decision.name : undefined),
          },
          ...ifDefined('emittedContractHash', storageHashOf(prepared.value.contractJson)),
          onPlannerWarnings: run.onPlannerWarnings(ctx.config.target.targetId),
          onPrismaContractSpaceApplied: prismaContractSpaceAppliedReporter(ctx.report, run),
          onUnreadableOrigin: ({ path, reason }) =>
            run.add({
              code: 'MIGRATION.ORIGIN_SNAPSHOT_UNREADABLE',
              severity: 'warn',
              summary: `Could not read the contract snapshot ${displayPath(path, ctx.cwd)}, which holds the contract the database is at`,
              why: `${reason}. db update plans without it, so the questions about data it would lose name what they remove by its storage name, and a rename statement cannot be resolved.`,
              nextActions: [],
              where: { path: displayPath(path, ctx.cwd) },
            }),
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
            command: 'db update',
            changed: 'Database updated',
            invocation: cliInvocation(ctx, args.flags.db),
            rerunAdvancing: (name) => rerunWith({ advanceRef: name }),
          },
        );
        diagnostics = [...run.diagnostics(), ...refs.diagnostics];

        migrationPlan = result.value.migrationPlan;
        document = updateDocument({
          mode,
          value: result.value,
          advancedRef: refs.advancedRef,
          plannedAdvanceRef: refs.plannedAdvanceRef,
          statements: previewConsents,
        });
      } catch (error) {
        // A refused, mistyped or cancelled answer is the engine's own error, and
        // the engine settles it by its code: cancellation exits 3, everything else 2.
        // It is thrown on, keeping its code, with what the run recorded.
        if (error instanceof EngineStructuredError) {
          throw run.failure(error);
        }
        if (
          !CliStructuredError.is(error) &&
          isStructuredError(error) &&
          error.code === 'CONTRACT.VALIDATION_FAILED'
        ) {
          return notOk(
            failedWithFindings(
              errorContractValidationFailed(
                `Contract at ${snapshotContractPath} failed to deserialize: ${error.message}`,
                {
                  where: { path: snapshotContractPath },
                  meta: contractValidationMeta(error),
                  ...(destination?.source === 'snapshot'
                    ? {
                        artifact: 'snapshot' as const,
                        ...ifDefined('rewrittenBy', destinationRewrite),
                      }
                    : {}),
                },
              ),
            ),
          );
        }
        return notOk(
          failedWithFindings(
            errorFromCaught(error, (message) => `Unexpected error during db update: ${message}`, {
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
          updatePresentations({
            configuredExtensionIds: configuredExtensionIdsOf(ctx.config.extensions),
            document,
            output,
            invocation: {
              ...cliInvocation(ctx, args.flags.db),
              rerunArgs: rerunFlags(args.flags),
            },
            migrationPlan,
            contractPath: prepared.value.contractDisplayPath,
            database: prepared.value.database,
            to: args.flags.to,
            dryRun: args.flags.dryRun,
            statements: [...planned, ...previewConsents],
          }),
        ),
      );
    },
  });
}

/**
 * The `migration plan` that takes the database where `db update` goes: to `destination`, the
 * contract `--to` named, or else the emitted contract. The migrations and refs are read offline;
 * when the database cannot be read, the user chooses where the plan starts, told why.
 */
async function migrationPlanIfReachable(
  inputs: Omit<Parameters<typeof prepareMigrationRun>[0], 'retryCommand'>,
  destination: ResolveContractRefToSnapshotSuccess | undefined,
  invocation: CliInvocation,
): Promise<MigrationPlanArguments> {
  const end: PlanEnd =
    destination === undefined
      ? { kind: 'emitted' }
      : destination.ref !== undefined
        ? { kind: 'ref', name: destination.ref.name }
        : { kind: 'contract', hash: destination.hash };
  const prepared = await prepareMigrationRun({
    ...inputs,
    retryCommand: () => cliCommand(invocation, 'db update'),
  });
  if (!prepared.ok) {
    return {
      from: migrationPlanChoice(
        undefined,
        'The CLI could not prepare a connection to the database from the config',
      ),
      to: migrationPlanTo(NO_MIGRATIONS, end),
    };
  }
  const { client, dbConnection, migrationsDir } = prepared.value;
  const emittedHash = storageHashOf(prepared.value.contractJson);
  const space = await readPlanSpace(migrationsDir, emittedHash).catch(
    (error: unknown) =>
      `The CLI could not read the migrations: ${MigrationToolsError.is(error) ? error.why : causeText(error)}`,
  );
  const readSignature = async () => {
    await client.connect(dbConnection, {
      existingDatabaseOnly: true,
      connectTimeoutMs: SIGNATURE_READ_TIMEOUT_MS,
    });
    return { kind: 'read', signature: await client.readSignature() } as const;
  };
  const settled = readSignature()
    .catch((error: unknown) => ({ kind: 'failed', cause: causeText(error) }) as const)
    .finally(() => closeQuietly(client));
  const read = await settledWithin(settled, SIGNATURE_READ_TIMEOUT_MS);
  const position: DatabasePosition =
    read === undefined
      ? {
          kind: 'unknown',
          reason: `The CLI could not read the database within ${SIGNATURE_READ_TIMEOUT_MS / 1000} seconds to find the contract it is at`,
        }
      : read.kind === 'failed'
        ? { kind: 'unknown', reason: `The CLI could not read the database: ${read.cause}` }
        : databasePositionOf(read.signature?.storageHash);
  const sign = cliCommand(invocation, 'db sign');
  if (typeof space !== 'string') {
    return read?.kind === 'read'
      ? migrationPlanForDatabase(space, read.signature, end, sign)
      : migrationPlanArguments(space, position, end, sign);
  }
  return {
    from: migrationPlanChoice(undefined, space),
    to: migrationPlanTo({ ...NO_MIGRATIONS, ...ifDefined('emittedHash', emittedHash) }, end),
  };
}

/** A space read as having no migrations and no refs, for when the migrations cannot be read. */
const NO_MIGRATIONS: PlanSpace = { graph: reconstructGraph([]), refs: {} };

function causeText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function readPlanSpace(
  migrationsDir: string,
  emittedHash: string | undefined,
): Promise<PlanSpace> {
  const appDir = spaceMigrationDirectory(migrationsDir, APP_SPACE_ID);
  const { packages, problems } = await readMigrationsDir(appDir, { migrationsDir });
  const [problem] = problems;
  if (problem !== undefined) {
    await readMigrationPackage(join(appDir, problem.dirName), { migrationsDir });
  }
  return {
    graph: reconstructGraph(packages),
    refs: await readRefs(spaceRefsDirectory(appDir)),
    ...ifDefined('emittedHash', emittedHash),
  };
}

/** How long the refusal waits for the database before it leaves the plan's origin to the user. */
const SIGNATURE_READ_TIMEOUT_MS = 3000;

function settledWithin<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(undefined), ms);
    timer.unref();
    void promise.then((value) => {
      clearTimeout(timer);
      resolve(value);
    });
  });
}
