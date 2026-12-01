import { ormConfigSection } from '@internal/config-loader';
import {
  APP_SPACE_ID,
  type MigrationPlannerConflict,
  type MigrationSubjectJson,
  migrationSubjectJson,
} from '@internal/framework-components/control';
import { canonicalizeJson } from '@internal/framework-components/utils';
import { MigrationToolsError } from '@internal/migration-tools/errors';
import { readMigrationPackage, readMigrationsDir } from '@internal/migration-tools/io';
import { reconstructGraph } from '@internal/migration-tools/migration-graph';
import { advanceRef, readRefs } from '@internal/migration-tools/refs';
import { spaceMigrationDirectory, spaceRefsDirectory } from '@internal/migration-tools/spaces';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import { isStructuredError } from '@internal/utils/structured-error';
import type { FutureCase } from '@internal/utils/types';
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
import {
  MATCHING_DATABASE,
  prepareAppliedSnapshot,
  STRUCTURE_UNCHANGED,
} from '../../control-api/operations/storage-contract';
import { matchConsents } from '../../control-api/statements/plan-questions';
import type { AppliedStatementReport } from '../../control-api/statements/report-applied-statements';
import { renamedAndDeleted } from '../../control-api/statements/resolve-statements';
import { statementFlag } from '../../control-api/statements/statement-flag';
import {
  ENTITY_WORDS,
  isStatementVerb,
  type StatementText,
} from '../../control-api/statements/statement-text';
import type {
  AskedDataLoss,
  AskedSubject,
  CreateControlClient,
  DbUpdateSuccess,
  DeletedEnumValue,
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
import { migrationsDirFor } from '../migration/paths';
import { normalizeError } from '../normalize-error';
import { promptPlanQuestions } from '../plan-question-prompt';
import { reportPrismaSpaceApplied } from '../prisma-space-report';
import { controlProgressReporter } from '../progress';
import { dbUpdateStatementVerbs } from '../statement-verbs';
import { migrationResultBlocks, migrationResultNextActions } from './migration-blocks';
import { plannerWarningsCollector } from './planner-warnings';
import { prepareMigrationRun, storageHashOf } from './prepare';
import { recordAppliedContract } from './record-applied-contract';
import {
  planOrApplyRefFields,
  refAdvancementDecision,
  refAdvancementOf,
  refAdvancementRefusal,
} from './ref-advancement';
import { unrecordedSnapshotWarning } from './unrecorded-snapshots';

/**
 * Said after `db update --delete` at a storage the run did not change, when the run recorded its
 * answer: the answer is recorded for every database there, so each other one that still holds the
 * earlier data is changed by hand, as the kind of subject needs.
 */
function unchangedStorageDeleteWarning(
  applied: readonly AppliedStatementReport[],
  deletedEnumValues: readonly DeletedEnumValue[],
): string {
  const edits = applied.flatMap((report) => {
    if (report.verb !== 'delete' || !('subject' in report.statement)) return [];
    const { statement, description } = report;
    const stored = deletedEnumValues.find(
      ({ subject }) => canonicalizeJson(subject) === canonicalizeJson(statement.subject),
    );
    return [byHandEdit(statement.subject.kind, description, stored)];
  });
  const [only] = edits;
  const byHand =
    edits.length === 1 && only !== undefined
      ? `Any of those databases that still holds ${only.data} needs the same change by hand: ${only.change}.`
      : `Any of those databases that still holds the data this run deleted needs the same changes by hand: ${edits.map(({ alone }) => alone).join('; ')}.`;
  return `${STRUCTURE_UNCHANGED}, so this answer counts for every ${MATCHING_DATABASE}, and db update will not ask about it on the others. ${byHand} A database you already changed needs nothing more.`;
}

/** The data a deleted subject leaves in another database, and the change that deletes it there, also said on its own. */
interface ByHandEdit {
  readonly data: string;
  readonly change: string;
  readonly alone: string;
}

function byHandEdit(
  kind: MigrationSubjectJson['kind'],
  description: string,
  stored: DeletedEnumValue | undefined,
): ByHandEdit {
  const named = (word: string) =>
    description.startsWith('delete ') ? description.slice('delete '.length) : word;
  const edit = (data: string, change: string, alone: string): ByHandEdit => ({
    data,
    change,
    alone,
  });
  switch (kind) {
    case 'model': {
      const rows = `the rows of ${named(ENTITY_WORDS.model)}`;
      return edit(rows, 'delete those rows', `delete ${rows}`);
    }
    case 'enumValue': {
      const member = named(ENTITY_WORDS.enumValue);
      const value = stored?.value ?? `the stored value of ${member}`;
      const quoted = /"([^"]*)\.[^".]*"$/.exec(member)?.[1];
      const enumName = quoted === undefined ? 'the same enum' : `"${quoted}"`;
      const notTheNewOne =
        stored?.alsoStoredBy === undefined
          ? ''
          : `. "${stored.alsoStoredBy}" will not do: it is stored as ${value} too`;
      const change = `give each row that holds ${value} the stored value of another enum value of ${enumName}, or no value if the field is optional${notTheNewOne}`;
      return edit(
        stored === undefined ? `the stored value of ${member}` : `the stored value ${value}`,
        change,
        change,
      );
    }
    case 'field':
    case 'valueObjectField': {
      const values = `the values of ${named(ENTITY_WORDS[kind])}`;
      return edit(
        values,
        'change them to what the new field should hold',
        `change ${values} to what the new field should hold`,
      );
    }
    case 'storage': {
      const data = `the data of ${named(ENTITY_WORDS.storage)}`;
      return edit(data, 'delete it', `delete ${data}`);
    }
    default: {
      const later: FutureCase = kind;
      throw new InvariantError(`db update applied a statement of the subject kind "${later}".`);
    }
  }
}

function updatePresentations(inputs: {
  readonly document: MigrationCommandResult;
  /** Where the CLI ran and the `--config`, `--db` and other flags it was given, which printed commands repeat. */
  readonly invocation: CliInvocation;
  /** The `migration plan` that takes the database, as it was before the run, where the run went. */
  readonly migrationPlan: MigrationPlanArguments | undefined;
  readonly contractPath: string;
  readonly database: string | undefined;
  readonly to: string | undefined;
  readonly dryRun: boolean;
  readonly statements: readonly StatementText[];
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
      ...migrationResultBlocks(document, inputs.invocation, inputs.migrationPlan),
    ],
    json: () => document,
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
  readonly targetId: string;
  readonly advancedRef: { readonly name: string; readonly hash: string } | null;
  readonly plannedAdvanceRef: { readonly name: string; readonly hash: string } | null;
  readonly startedAt: number;
  /** The statements the run was given, which a dry run's questions are marked answered by. */
  readonly statements: readonly StatementText[];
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
    ...(inputs.plannerWarnings.length > 0 ? { plannerWarnings: inputs.plannerWarnings } : {}),
    advancedRef: inputs.advancedRef,
    plannedAdvanceRef: inputs.plannedAdvanceRef,
    summary: value.summary,
    timings: { total: Date.now() - inputs.startedAt },
  };
}

function answerRerunAdvancing(
  withStatements: ((refFlags: readonly string[]) => readonly string[]) | undefined,
  rerunWith: (refFlags: { advanceRef?: string }) => readonly string[],
): ((name: string) => readonly string[]) | undefined {
  return withStatements === undefined
    ? undefined
    : (name) => withStatements(rerunWith({ advanceRef: name }));
}

/**
 * Whether a `--delete` of a namespace the run was given answered this question: it answers every
 * question about a model or field of that namespace, so a rerun needs only the namespace.
 */
function deletedByGivenNamespace(
  verb: string,
  removedNamespace: string | undefined,
  given: readonly StatementText[],
): boolean {
  return (
    verb === 'delete' &&
    removedNamespace !== undefined &&
    given.some((statement) => statement.verb === 'delete' && statement.text === removedNamespace)
  );
}

function uniqueStatements(statements: readonly StatementText[]): readonly StatementText[] {
  return statements.filter(
    (statement, index) =>
      statements.findIndex(
        ({ verb, text }) => verb === statement.verb && text === statement.text,
      ) === index,
  );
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
        '--allow. Where nobody can answer, it refuses and lists every question. Use\n' +
        '--dry-run to see the operations and the questions without applying anything.\n' +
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
            commandName: args.flags.dryRun ? 'db update --dry-run' : 'db update',
            rerunArgs: [
              ...rerunFlags(args.flags),
              ...[...planned, ...previewConsents, ...unansweredConsents(ctx.statements)].map(
                statementFlag,
              ),
            ],
            canRunOffline: false,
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
      const preflight = await prepareAppliedSnapshot({
        contractJson,
        contractJsonPath: snapshotContractPath,
        config: ctx.config,
        client,
        ...(destination?.source === 'snapshot'
          ? { snapshot: { rewrittenBy: destinationRewrite } }
          : {}),
      });
      if (!preflight.ok) {
        return notOk(normalizeError(preflight.failure));
      }
      const snapshotIR = preflight.value;
      const advancement = refAdvancementOf(decision, snapshotIR);

      const mode = args.flags.dryRun ? 'plan' : 'apply';
      let document: MigrationCommandResult;
      let migrationPlan: MigrationPlanArguments | undefined;
      let diagnostics: readonly Diagnostic[] = [];
      let snapshotDiagnostics: readonly Diagnostic[] = [];
      let answerLostRerun: ((refFlags: readonly string[]) => readonly string[]) | undefined;
      const answers: StatementText[] = [];
      const promptAnswers = promptPlanQuestions(ctx.prompt, ctx.statements);
      try {
        await client.connect(dbConnection);

        const plannerWarnings = plannerWarningsCollector(ctx.report);
        const statementArgs = [
          ...planned,
          ...previewConsents,
          ...unansweredConsents(ctx.statements),
        ].map(statementFlag);
        const result = await client.dbUpdate({
          onUnrecordedSnapshot: unrecordedSnapshotWarning(ctx.report, 'db update', ctx.cwd),
          contract: contractJson,
          mode,
          migrationsDir,
          statements: [...planned, ...previewConsents],
          ...ifDefined('ref', destination?.ref),
          ...(args.flags.permitPolicyChange === true ? { permitPolicyChange: true } : {}),
          answerQuestions: async (questions, ...rest) => {
            const answered = await promptAnswers(questions, ...rest);
            answered.forEach((answer, index) => {
              if (
                answer !== undefined &&
                isStatementVerb(answer.verb) &&
                !deletedByGivenNamespace(answer.verb, questions[index]?.removedNamespace, given)
              ) {
                answers.push({ verb: answer.verb, text: answer.text });
              }
            });
            return answered;
          },
          invocation: {
            ...cliInvocation(ctx, args.flags.db),
            rerunArgs: rerunFlags(args.flags),
            statementArgs,
          },
          ...ifDefined('emittedContractHash', storageHashOf(prepared.value.contractJson)),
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
          const storageUnchanged = result.value.originStorageHash === appliedHash;
          const answerAtStake =
            storageUnchanged && result.value.appliedStatements.length > 0
              ? (refFlags: readonly string[]) => [
                  ...refFlags,
                  ...uniqueStatements([...given, ...answers]).map(statementFlag),
                ]
              : undefined;
          const recorded = await recordAppliedContract(
            {
              config: ctx.config,
              migrationsDir,
              hash: appliedHash,
              contractIR: snapshotIR,
              answered: storageUnchanged,
            },
            {
              command: 'db update',
              changed: 'Database updated',
              rerun: cliCommand(
                cliInvocation(ctx, args.flags.db),
                'db update',
                rerunFlags(args.flags),
              ),
              answer:
                answerAtStake === undefined
                  ? undefined
                  : {
                      applied: result.value.appliedStatements,
                      rerun: cliCommand(
                        cliInvocation(ctx, args.flags.db),
                        'db update',
                        answerAtStake(rerunFlags(args.flags)),
                      ),
                    },
            },
          );
          if (recorded.kind === 'not-written') {
            snapshotDiagnostics = [recorded.diagnostic];
            answerLostRerun = answerAtStake;
          } else if (recorded.warning !== undefined) {
            ctx.report({ kind: 'message', severity: 'warn', text: recorded.warning });
          }
          if (
            storageUnchanged &&
            recorded.kind === 'written' &&
            result.value.appliedStatements.some(({ verb }) => verb === 'delete')
          ) {
            ctx.report({
              kind: 'message',
              severity: 'warn',
              text: unchangedStorageDeleteWarning(
                result.value.appliedStatements,
                result.value.deletedEnumValues ?? [],
              ),
            });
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
            command: 'db update',
            changed: 'Database updated',
            invocation: cliInvocation(ctx, args.flags.db),
            rerunAdvancing: (name) => rerunWith({ advanceRef: name }),
            ...ifDefined('answerRerun', answerRerunAdvancing(answerLostRerun, rerunWith)),
          },
        );
        diagnostics = [...snapshotDiagnostics, ...refs.diagnostics];

        migrationPlan = result.value.migrationPlan;
        document = updateDocument({
          mode,
          value: result.value,
          targetId: ctx.config.target.targetId,
          advancedRef: refs.advancedRef,
          plannedAdvanceRef: refs.plannedAdvanceRef,
          startedAt,
          statements: previewConsents,
          plannerWarnings: plannerWarnings.collected(),
        });
      } catch (error) {
        // A refused, mistyped or cancelled answer is the engine's own error, and
        // the engine settles it: cancellation exits 3, everything else 2. Catching
        // it here would restate it as this command's failure and lose that.
        if (error instanceof EngineStructuredError) {
          throw error;
        }
        if (
          !CliStructuredError.is(error) &&
          isStructuredError(error) &&
          error.code === 'CONTRACT.VALIDATION_FAILED'
        ) {
          return notOk(
            normalizeError(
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
          normalizeError(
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
        text: `Total time: ${document.timings.total}ms`,
      });

      return ok(
        ctx.present(
          { data: document, ...(diagnostics.length === 0 ? {} : { diagnostics }) },
          updatePresentations({
            document,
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
  inputs: Parameters<typeof prepareMigrationRun>[0],
  destination: ResolveContractRefToSnapshotSuccess | undefined,
  invocation: CliInvocation,
): Promise<MigrationPlanArguments> {
  const end: PlanEnd =
    destination === undefined
      ? { kind: 'emitted' }
      : destination.ref !== undefined
        ? { kind: 'ref', name: destination.ref.name }
        : { kind: 'contract', hash: destination.hash };
  const prepared = await prepareMigrationRun(inputs);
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
