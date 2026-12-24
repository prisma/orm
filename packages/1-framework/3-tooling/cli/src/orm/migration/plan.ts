import { ormConfigSection } from '@internal/config-loader';
import { ifDefined } from '@internal/utils/defined';
import type { Block, Presentations, Text, TreeNode } from '@prisma/cli-engine';
import { flag } from '@prisma/cli-engine';
import type { Diagnostic, NextAction } from '@prisma/cli-engine/protocol';
import { notOk, ok } from '@prisma/cli-engine/protocol';
import { join, resolve } from 'pathe';
import type {
  ContractSpaceSeedPhaseRecord,
  ContractSpaceSeedPhaseResult,
  RemovedSpaceFolder,
} from '../../control-api/operations/contract-space-seed-phase';
import type { MigrationPlanResult } from '../../control-api/operations/migration-plan';
import { executeMigrationPlanCommand } from '../../control-api/operations/migration-plan';
import type { DefaultOriginForks } from '../../control-api/operations/plan-resolution';
import { renamedAndDeleted } from '../../control-api/statements/resolve-statements';
import { shellQuoted, statementFlag } from '../../control-api/statements/statement-flag';
import { convertAndDelete, isStatementVerb } from '../../control-api/statements/statement-text';
import type { CreateControlClient } from '../../control-api/types';
import { errorConvertAndDelete } from '../../utils/cli-errors';
import {
  RECORDED_CONTRACT_REF_FORMS,
  RECORDED_OR_EMPTY_CONTRACT_REF_FORMS,
} from '../../utils/contract-ref-forms';
import { previewBlockHeader } from '../../utils/formatters/migrations';
import { configuredExtensionIdsOf } from '../../utils/leftover-extension';
import { runCommandAction } from '../../utils/next-actions';
import {
  type CliInvocation,
  cliCommand,
  cliInvocation,
  selfEmitCommand,
} from '../../utils/printed-command';
import { plannerWarningDiagnostic } from '../db/run-record';
import { defineOrmCommand } from '../define-command';
import { normalizeError } from '../normalize-error';
import { type MigrationPlanOutput, migrationPlanOutputOf } from '../output/migration';
import { outputSchemaSpecifier } from '../output/schema-files';
import { promptPlanQuestions } from '../plan-question-prompt';
import {
  removedSpaceFolderBlocks,
  spaceFolderNotRemovedDiagnostic,
} from '../removed-space-folders';
import { appliedStatementBlocks } from '../statement-blocks';
import { migrationPlanStatementVerbs } from '../statement-verbs';
import { appMigrationsDirFor, contractPathFor, displayPath, migrationsDirFor } from './paths';

function hashRow(label: string, hash: string | null): { label: string; value: Text } {
  return {
    label,
    value:
      hash === null
        ? [{ text: '(baseline)', tone: 'muted' }]
        : [{ text: hash, tone: 'identifier' }],
  };
}

/**
 * Where the run put things: the contract edge it planned, then every directory
 * it wrote — the app-space package, the auto-baseline package that precedes it,
 * and any extension-space package the seed phase materialised.
 */
function outcomeFields(result: MigrationPlanResult, migrationsRelative: string): Block {
  return {
    kind: 'fields',
    rows: [
      hashRow('from', result.from),
      hashRow('to', result.to),
      ...(result.baselineDir === undefined
        ? []
        : [{ label: 'baseline', value: result.baselineDir }]),
      ...(result.dir === undefined ? [] : [{ label: 'app space', value: result.dir }]),
      ...result.emittedExtensionDirs.map((entry) => ({
        label: `space ${entry.spaceId}`,
        value: join(migrationsRelative, entry.spaceId, entry.dirName),
      })),
    ],
  };
}

function operationNodes(operations: MigrationPlanResult['operations']): readonly TreeNode[] {
  return operations.map((operation) =>
    operation.operationClass === 'destructive'
      ? { label: operation.label, status: 'warn' }
      : { label: operation.label },
  );
}

/**
 * One tree root per written package: the auto-baseline package first (when
 * this run wrote one), then the app-space package. A baseline-only run has
 * no `dir`, so the app-space root falls back to `baselineDir`.
 */
function operationRoots(result: MigrationPlanResult): readonly TreeNode[] {
  const baselineOperations = result.baselineOperations ?? [];
  return [
    ...(baselineOperations.length > 0 && result.baselineDir !== undefined
      ? [{ label: result.baselineDir, children: operationNodes(baselineOperations) }]
      : []),
    ...(result.operations.length > 0
      ? [
          {
            label: result.dir ?? result.baselineDir ?? 'operations',
            children: operationNodes(result.operations),
          },
        ]
      : []),
  ];
}

function operationBlocks(result: MigrationPlanResult): readonly Block[] {
  const written = [...(result.baselineOperations ?? []), ...result.operations];
  if (written.length === 0) {
    return [];
  }
  const destructive = written.some((operation) => operation.operationClass === 'destructive');
  return [
    {
      kind: 'tree',
      roots: operationRoots(result),
    },
    ...(destructive
      ? [
          {
            kind: 'summary' as const,
            status: 'warn' as const,
            text: 'This migration contains destructive operations that may cause data loss.',
          },
        ]
      : []),
  ];
}

/** Statements a database would run, printed verbatim rather than laid out. */
function previewBlocks(result: MigrationPlanResult): readonly Block[] {
  const preview = result.preview;
  if (preview === undefined) {
    return [];
  }
  const statements = preview.statements
    .map((statement) => statement.text.trim())
    .filter((text) => text.length > 0)
    .map((text) => (text.endsWith(';') ? text : `${text};`));
  if (statements.length === 0) {
    return [];
  }
  return [
    { kind: 'summary', status: 'info', tone: 'muted', text: previewBlockHeader(preview) },
    { kind: 'drawing', lines: statements },
  ];
}

function originNoticeBlocks(result: MigrationPlanResult): readonly Block[] {
  if (result.fromDefaulted !== true) {
    return [];
  }
  return [
    {
      kind: 'summary',
      status: 'info',
      tone: 'muted',
      text: 'No db ref set — planning from an empty database. Run db init, db update, or db sign if a database already exists.',
    },
  ];
}

function temporaryValueBlocks(result: MigrationPlanResult): readonly Block[] {
  return result.temporaryValues.map(
    ({ field, value }): Block => ({
      kind: 'summary',
      status: 'warn',
      text: `Field "${field}" gets the temporary value ${value} where existing data has none. To choose the value, plan again with ${statementFlag({ verb: 'backfill', text: field })}.`,
    }),
  );
}

function originForksDiagnostic(forks: DefaultOriginForks): Diagnostic {
  return {
    code: 'MIGRATION.PLAN_ORIGIN_FORKS',
    severity: 'warn',
    summary: `The default origin ref '${forks.refName}' points at ${forks.refHash}, which already has a migration leading to ${forks.outgoingTo.join(', ')}`,
    why: 'Planning from it forks the migration graph; pass --from to choose the origin explicitly.',
    nextActions: [],
    meta: {
      ref: { name: forks.refName, hash: forks.refHash },
      outgoingTo: [...forks.outgoingTo],
    },
  };
}

/** The origin caveat and the planner's warnings, as `warn` diagnostics. */
function planDiagnostics(result: MigrationPlanResult, targetId: string): readonly Diagnostic[] {
  return [
    ...(result.originForks === undefined ? [] : [originForksDiagnostic(result.originForks)]),
    ...(result.plannerWarnings ?? []).map((warning) => plannerWarningDiagnostic(targetId, warning)),
  ];
}

function planBlocks(result: MigrationPlanResult, migrationsRelative: string): readonly Block[] {
  const outcome = outcomeFields(result, migrationsRelative);
  if (result.noOp) {
    return [
      {
        kind: 'summary',
        status: 'ok',
        text: result.appliedStatements.length > 0 ? result.summary : 'No changes detected',
      },
      ...appliedStatementBlocks(result.appliedStatements),
      outcome,
    ];
  }
  if (result.pendingPlaceholders === true) {
    return [
      { kind: 'summary', status: 'warn', text: result.summary },
      ...originNoticeBlocks(result),
      ...operationBlocks(result),
      ...temporaryValueBlocks(result),
      ...appliedStatementBlocks(result.appliedStatements),
      outcome,
    ];
  }
  return [
    {
      kind: 'summary',
      status: result.operations.length === 0 ? 'warn' : 'ok',
      text: result.summary,
    },
    ...originNoticeBlocks(result),
    ...operationBlocks(result),
    ...temporaryValueBlocks(result),
    ...appliedStatementBlocks(result.appliedStatements),
    outcome,
    ...previewBlocks(result),
  ];
}

function writtenDirs(result: MigrationPlanResult, migrationsRelative: string): readonly string[] {
  const dirs = [
    ...(result.baselineDir === undefined ? [] : [result.baselineDir]),
    ...(result.dir === undefined ? [] : [result.dir]),
    ...result.emittedExtensionDirs.map((entry) =>
      join(migrationsRelative, entry.spaceId, entry.dirName),
    ),
  ];
  return [...new Set(dirs)];
}

function planNextActions(
  result: MigrationPlanResult,
  migrationsRelative: string,
  invocation: CliInvocation,
  to: string | undefined,
): readonly NextAction[] {
  if (result.pendingPlaceholders === true) {
    const stubFiles = (result.placeholderDirs ?? []).map((dir) => join(dir, 'migration.ts'));
    const migrationTs = stubFiles.at(-1) ?? join('<dir>', 'migration.ts');
    return [
      {
        kind: 'edit-file',
        label: `Replace each placeholder(...) call in ${stubFiles.join(' and ') || migrationTs} with your query`,
      },
      runCommandAction(
        'Run it to self-emit ops.json and ops.source.json, and attest the package',
        selfEmitCommand(invocation, resolve(invocation.cwd, migrationTs)),
      ),
    ];
  }
  const updateTo = result.toEmitted === true ? undefined : to;
  const dbUpdate = runCommandAction(
    updateTo === undefined
      ? 'Bring the development database and the db ref to the emitted contract'
      : "Bring the development database and the db ref to the migration's contract",
    cliCommand(invocation, 'db update', [
      ...(updateTo === undefined ? [] : ['--to', shellQuoted(updateTo)]),
      '--advance-ref',
      'db',
    ]),
  );
  const written = writtenDirs(result, migrationsRelative);
  if (written.length === 0) {
    return result.dbRefOutsideGraph === true ? [dbUpdate] : [];
  }
  return [
    { kind: 'edit-file', label: `Review ${written.join(' and ')}` },
    result.dbRefOutsideGraph === true
      ? dbUpdate
      : runCommandAction('Apply the migration', cliCommand(invocation, 'db migrate')),
  ];
}

function planPresentations(inputs: {
  readonly document: MigrationPlanResult;
  readonly output: MigrationPlanOutput;
  readonly contractPath: string;
  readonly appMigrationsRelative: string;
  readonly migrationsRelative: string;
  readonly from: string | undefined;
  readonly to: string | undefined;
  readonly name: string | undefined;
  readonly invocation: CliInvocation;
  readonly removedSpaceFolders: readonly RemovedSpaceFolder[];
  readonly cwd: string;
  readonly configuredExtensionIds: ReadonlySet<string>;
}): Presentations {
  return {
    stdout: () => writtenDirs(inputs.document, inputs.migrationsRelative).map((value) => [value]),
    human: (): readonly Block[] => [
      {
        kind: 'fields',
        rail: true,
        rows: [
          { label: 'contract', value: inputs.contractPath },
          { label: 'migrations', value: inputs.appMigrationsRelative },
          ...(inputs.from === undefined ? [] : [{ label: 'from', value: inputs.from }]),
          ...(inputs.to === undefined ? [] : [{ label: 'to', value: inputs.to }]),
          ...(inputs.name === undefined ? [] : [{ label: 'name', value: inputs.name }]),
        ],
      },
      ...planBlocks(inputs.document, inputs.migrationsRelative),
      ...removedSpaceFolderBlocks(
        inputs.removedSpaceFolders,
        inputs.cwd,
        inputs.configuredExtensionIds,
      ),
    ],
    json: () => inputs.output,
    next: () =>
      planNextActions(inputs.document, inputs.migrationsRelative, inputs.invocation, inputs.to),
  };
}

export function createMigrationPlanCommand(createClient: CreateControlClient) {
  return defineOrmCommand({
    help: {
      summary: 'Plan a migration from contract changes',
      description:
        'Compares the emitted contract against the latest on-disk migration state\n' +
        'and produces a new migration package with the required operations.\n' +
        'On an empty migrations directory a baseline package is derived from the\n' +
        '`db` ref first. A plan that would lose data is written only once you say\n' +
        'what each such operation means: --rename to keep the data under a new\n' +
        'name, or --delete to let it go. Where nobody can answer, the command\n' +
        'refuses and lists every question. Offline — does not consult the database.',
      examples: [
        'migration plan',
        // biome-ignore lint/plugin/no-family-vocabulary: a migration slug a user would plausibly type, not a schema concept
        'migration plan --name add-users-table',
        'migration plan --to <migration-dir>^ --name rollback',
        'migration plan --rename Profile:User --delete Legacy',
        'migration plan --json',
      ],
    },
    outputSchema: outputSchemaSpecifier('migration plan'),
    args: {
      flags: {
        name: flag.string({ brief: 'Name slug for the migration directory', placeholder: 'slug' }),
        from: flag.string({
          brief: `Starting contract reference (${RECORDED_OR_EMPTY_CONTRACT_REF_FORMS})`,
          placeholder: 'contract',
        }),
        to: flag.string({
          brief: `Destination contract reference (${RECORDED_CONTRACT_REF_FORMS}); defaults to the emitted contract`,
          placeholder: 'contract',
        }),
      },
    },
    statements: migrationPlanStatementVerbs,
    needs: { config: ormConfigSection },
    handler: async (args, ctx) => {
      let spaceFolders: Pick<ContractSpaceSeedPhaseResult, 'removed' | 'notRemoved'> = {
        removed: [],
        notRemoved: [],
      };
      const seeded = (record: ContractSpaceSeedPhaseRecord): void => {
        if (record.action !== 'updated') {
          return;
        }
        const step = `Seed contract space ${record.spaceId}`;
        ctx.report({ kind: 'step-started', step, id: record.spaceId });
        ctx.report({
          kind: 'step-finished',
          step,
          id: record.spaceId,
          outcome: 'ok',
          data: { newHash: record.newHash, newMigrationDirs: record.newMigrationDirs },
        });
      };
      const conflicting = convertAndDelete(
        ctx.statements
          .values()
          .flatMap(({ verb, text }) => (isStatementVerb(verb) ? [{ verb, text }] : [])),
      );
      if (conflicting !== undefined) {
        return notOk(normalizeError(errorConvertAndDelete(conflicting)));
      }
      const contradicted = renamedAndDeleted(
        ctx.statements
          .values()
          .flatMap(({ verb, text }) => (isStatementVerb(verb) ? [{ verb, text }] : [])),
      );
      if (contradicted !== undefined) return notOk(normalizeError(contradicted));
      const planned = await executeMigrationPlanCommand(
        {
          config: ctx.config,
          cwd: ctx.cwd,
          ...ifDefined('configPath', ctx.configPath),
          ...ifDefined('name', args.flags.name),
          ...ifDefined('from', args.flags.from),
          ...ifDefined('to', args.flags.to),
          statementArgs: ctx.statements
            .values()
            .flatMap(({ verb, text }) =>
              isStatementVerb(verb) ? [statementFlag({ verb, text })] : [],
            ),
          statements: (['rename', 'convert', 'backfill'] as const).flatMap((verb) =>
            ctx.statements.take(verb).map(({ text }) => ({ verb, text })),
          ),
          answerQuestions: promptPlanQuestions(ctx.prompt, ctx.statements),
          client: createClient({
            family: ctx.config.family,
            target: ctx.config.target,
            adapter: ctx.config.adapter,
            ...ifDefined('driver', ctx.config.driver),
            extensions: ctx.config.extensions ?? [],
          }),
        },
        Date.now(),
        {
          onSeeded: seeded,
          onSpaceFoldersRemoved: (folders) => {
            spaceFolders = folders;
          },
        },
      );
      if (!planned.ok) {
        return notOk(normalizeError(planned.failure));
      }

      ctx.report({
        kind: 'message',
        severity: 'verbose',
        text: `Total time: ${planned.value.timings.total}ms`,
      });

      const contractPath = contractPathFor(ctx.config);
      const output = {
        ...migrationPlanOutputOf(planned.value),
        ...(spaceFolders.removed.length === 0
          ? {}
          : {
              removedSpaceFolders: spaceFolders.removed.map(({ spaceId, path }) => ({
                spaceId,
                path,
              })),
            }),
      };
      return ok(
        ctx.present(
          {
            data: output,
            diagnostics: [
              ...planDiagnostics(planned.value, ctx.config.target.targetId),
              ...spaceFolders.notRemoved.map((folder) =>
                spaceFolderNotRemovedDiagnostic(
                  folder,
                  ctx.cwd,
                  configuredExtensionIdsOf(ctx.config.extensions),
                  cliInvocation(ctx, undefined),
                ),
              ),
            ],
          },
          planPresentations({
            configuredExtensionIds: configuredExtensionIdsOf(ctx.config.extensions),
            document: planned.value,
            output,
            removedSpaceFolders: spaceFolders.removed,
            cwd: ctx.cwd,
            contractPath:
              contractPath === undefined ? '(unset)' : displayPath(contractPath, ctx.cwd),
            appMigrationsRelative: displayPath(appMigrationsDirFor(ctx.config), ctx.cwd),
            migrationsRelative: displayPath(migrationsDirFor(ctx.config), ctx.cwd),
            from: args.flags.from,
            to: args.flags.to,
            name: args.flags.name,
            invocation: cliInvocation(ctx, undefined),
          }),
        ),
      );
    },
  });
}
