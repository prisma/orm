import type { OperationPreview } from '@internal/framework-components/control';
import { InvariantError } from '@internal/utils/invariant-error';
import type { Block, TreeNode } from '@prisma/cli-engine';
import type { NextAction } from '@prisma/cli-engine/protocol';
import type { MigrationPlanArguments } from '../../control-api/operations/plan-arguments';
import { labelsText } from '../../control-api/statements/plan-questions';
import { statementFlag } from '../../control-api/statements/statement-flag';
import type { PerSpaceExecutionEntry, SignatureNotRemovedReport } from '../../control-api/types';
import { skippedOperationsText } from '../../utils/applied-summary';
import {
  type MigrationCommandResult,
  previewBlockHeader,
  renderPreviewStatement,
} from '../../utils/formatters/migrations';
import {
  byLeftoverExtensionKind,
  leftoverExtensionClause,
  leftoverExtensionKind,
} from '../../utils/leftover-extension';
import { runCommandAction } from '../../utils/next-actions';
import { declaredSettingsText } from '../../utils/policy-errors';
import type { DataProtectionKey } from '../../utils/policy-settings';
import {
  type CliInvocation,
  cliCommand,
  printedWayToTarget,
  quotedPlan,
} from '../../utils/printed-command';
import { appliedStatementBlocks } from '../statement-blocks';

interface PlannedOperation {
  readonly label: string;
  readonly operationClass: string;
}

function operationNode(operation: PlannedOperation): TreeNode {
  return operation.operationClass === 'destructive'
    ? { label: operation.label, status: 'warn' }
    : { label: operation.label };
}

function spaceLabel(space: PerSpaceExecutionEntry): string {
  switch (space.kind) {
    case 'app':
      return 'App space';
    case 'extension':
      return `Extension space: ${space.spaceId}`;
    default:
      throw new InvariantError(`A run reported a contract space of kind "${space.kind}".`);
  }
}

/**
 * One root per contract space, in the schedule order the runner used. A
 * space's post-apply signature is the last child of its own space, so the engine
 * draws it under the operations it signs.
 */
function spaceNodes(
  perSpace: ReadonlyArray<PerSpaceExecutionEntry>,
  mode: 'plan' | 'apply',
): readonly TreeNode[] {
  return perSpace.map((space) => ({
    label: [{ text: spaceLabel(space), tone: 'identifier' as const }],
    children: [
      ...(space.operations.length === 0
        ? [{ label: [{ text: '(no operations)', tone: 'muted' as const }] }]
        : space.operations.map(operationNode)),
      ...(mode === 'apply' && space.signature !== undefined
        ? [
            {
              label: [
                { text: 'signed with contract ', tone: 'muted' as const },
                { text: space.signature.storageHash, tone: 'identifier' as const },
              ],
            },
          ]
        : []),
    ],
  }));
}

/** What becomes of the objects no contract declares: this run can drop them, this run leaves them and a later `db update` can drop them, or this `db update` found none to drop. */
type UndeclaredObjects = 'dropped-by-this-run' | 'dropped-by-a-later-update' | 'none-found';

/**
 * The signatures of spaces the project no longer has that a run removed, or that an apply would remove. Removing a signature drops nothing the space created, but `db update` drops the objects it finds that no contract declares, which `undeclaredObjects` describes for this run.
 */
export function leftoverSignatureBlocks(
  signatures:
    | readonly {
        readonly space: string;
        readonly storageHash: string;
        readonly reason?: string;
        readonly next?: SignatureNotRemovedReport['next'];
      }[]
    | undefined,
  tense: 'removed' | 'would remove' | 'not removed after apply' | 'not removed after sign',
  configuredExtensionIds: ReadonlySet<string>,
  invocation: CliInvocation,
  undeclaredObjects: UndeclaredObjects = 'dropped-by-a-later-update',
): readonly Block[] {
  if (signatures === undefined || signatures.length === 0) return [];
  if (tense === 'not removed after apply' || tense === 'not removed after sign') {
    const done =
      tense === 'not removed after apply' ? 'The migration was applied' : 'The database was signed';
    return signatures.map(
      (signature): Block => ({
        kind: 'summary',
        status: 'warn',
        text: `${done}, but Prisma did not remove the signature of extension "${signature.space}", ${leftoverExtensionClause(leftoverExtensionKind(signature.space, configuredExtensionIds), true)}. ${(signature.reason ?? '').replace(/([^.])$/, '$1.')} ${
          signature.next === 'db-sign'
            ? `Run \`${cliCommand(invocation, 'db sign')}\` to remove it.`
            : `Run \`${cliCommand(invocation, 'db verify')}\` to see whether it is still there.`
        }`,
      }),
    );
  }
  const verb = tense === 'removed' ? 'Removed' : 'Would remove';
  return byLeftoverExtensionKind(signatures, ({ space }) => space, configuredExtensionIds).map(
    ({ kind, items }): Block => {
      const one = items.length === 1;
      const names = items.map(({ space }) => `"${space}"`).join(', ');
      const what = `${verb} the ${one ? 'signature of extension' : 'signatures of extensions'} ${names}, ${leftoverExtensionClause(kind, one)}: the record Prisma keeps of the contract ${one ? 'its' : 'their'} part of the database is at.`;
      const by = one ? 'it' : 'they';
      const goes =
        tense === 'removed'
          ? `Any object ${by} created that is listed as a drop above is gone, because no contract declares it.`
          : `An apply drops any object ${by} created that is listed as a drop above, because no contract declares it. To keep the object, declare it in your own contract first, with its indexes.`;
      const later =
        undeclaredObjects === 'dropped-by-a-later-update'
          ? ' A later `db update` can drop those that no contract declares.'
          : '';
      const text =
        undeclaredObjects === 'dropped-by-this-run'
          ? {
              removed: `${goes} Everything else ${by} created stays in the database; drop it yourself if you no longer need it.`,
              'still-configured': `${goes} Everything else ${by} created stays.`,
            }
          : {
              removed: `The database objects ${by} created stay in the database; drop them yourself if you no longer need them.${later}`,
              'still-configured': `The database objects ${by} created stay.${later}`,
            };
      return {
        kind: 'summary',
        status: 'info',
        text:
          kind === 'removed'
            ? `${what} ${text.removed}`
            : `${what} ${text['still-configured']} A database extension such a package needs is declared by your contract now.`,
      };
    },
  );
}

function destructiveWarningBlocks(hasDestructive: boolean): readonly Block[] {
  return hasDestructive
    ? [
        {
          kind: 'summary',
          status: 'warn',
          text: 'This migration contains destructive operations that may cause data loss.',
        },
      ]
    : [];
}

/**
 * The planned or executed operations. The per-space breakdown is the shape the
 * aggregate flow produces; the flat tree is the fallback for a result that
 * carries no breakdown.
 */
export function perSpaceBlocks(
  perSpace: ReadonlyArray<PerSpaceExecutionEntry>,
  mode: 'plan' | 'apply',
): readonly Block[] {
  const hasDestructive = perSpace.some((space) =>
    space.operations.some((operation) => operation.operationClass === 'destructive'),
  );
  return [
    { kind: 'tree', roots: spaceNodes(perSpace, mode) },
    ...destructiveWarningBlocks(hasDestructive),
  ];
}

function operationBlocks(result: MigrationCommandResult): readonly Block[] {
  const perSpace = result.perSpace;
  if (perSpace !== undefined && perSpace.length > 0) {
    return perSpaceBlocks(perSpace, result.mode);
  }
  if (result.plan.operations.length === 0) {
    return [];
  }
  const hasDestructive = result.plan.operations.some(
    (operation) => operation.operationClass === 'destructive',
  );
  return [
    { kind: 'tree', roots: result.plan.operations.map(operationNode) },
    ...destructiveWarningBlocks(hasDestructive),
  ];
}

/** The statements a database would run, printed verbatim rather than laid out. */
function previewBlocks(preview: OperationPreview | undefined): readonly Block[] {
  if (preview === undefined) {
    return [];
  }
  const header: Block = {
    kind: 'summary',
    status: 'info',
    tone: 'muted',
    text: previewBlockHeader(preview),
  };
  const statements = preview.statements
    .map((statement) => renderPreviewStatement(statement.text, statement.language))
    .filter((text): text is string => text !== undefined);
  return statements.length === 0
    ? [header, { kind: 'summary', status: 'info', tone: 'muted', text: 'No operations.' }]
    : [header, { kind: 'drawing', lines: statements }];
}

/**
 * The new required fields whose existing rows get a temporary value, and how to choose the value:
 * before the run, with `migrationPlan` instead; after it, by updating
 * the rows, since the database already has the new contract.
 */
function temporaryValueBlocks(
  result: MigrationCommandResult,
  invocation: CliInvocation,
  migrationPlan: MigrationPlanArguments | undefined,
): readonly Block[] {
  const choose = (field: string): string => {
    if (result.mode === 'apply') return ' To choose another value, update those rows.';
    if (migrationPlan === undefined) return '';
    const plan = printedWayToTarget(invocation, migrationPlan, [
      statementFlag({ verb: 'backfill', text: field }),
    ]);
    switch (plan.kind) {
      case 'on-disk':
        return ` ${plan.reason}. To fill the rows as they do, apply them with \`${plan.apply}\` instead.`;
      case 'none':
      case 'at-target':
        return ` No migration can be planned to choose it. ${plan.reason}.`;
      default:
        return ` To choose the value instead, plan a migration with ${quotedPlan(plan)}; then ${plan.afterPlan}.`;
    }
  };
  const get = result.mode === 'plan' ? 'would get' : 'got';
  return (result.temporaryValues ?? []).map(
    ({ field, value }): Block => ({
      kind: 'summary',
      status: 'warn',
      text: `Field "${field}" ${get} the temporary value ${value} where existing data has none.${choose(field)}`,
    }),
  );
}

function planSummaryText(result: MigrationCommandResult): string {
  const operations = result.plan.operations.length;
  const spaces = result.perSpace?.length ?? 0;
  return spaces > 0
    ? `Planned ${operations} operation(s) across ${spaces} contract space${spaces === 1 ? '' : 's'}`
    : `Planned ${operations} operation(s)`;
}

function applySummaryText(result: MigrationCommandResult): string {
  const executed = result.execution?.operationsExecuted ?? 0;
  const planned = result.plan.operations.length;
  const spaces = result.perSpace?.length ?? 0;
  const across = spaces > 0 ? ` across ${spaces} contract space${spaces === 1 ? '' : 's'}` : '';
  const policies = result.databasePoliciesUpdated;
  if (result.changedStorageEntities !== undefined) return result.summary;
  if (executed === 0) {
    return policies === undefined
      ? `Database already matches contract${across}`
      : `Policies updated: ${declaredSettingsText(policies)}`;
  }
  const applied =
    executed < planned
      ? `Applied ${executed} of ${planned} operation(s)${across}; ${skippedOperationsText(planned - executed)}`
      : `Applied ${executed} operation(s)${across}`;
  return policies === undefined
    ? applied
    : `${applied}; policies updated: ${declaredSettingsText(policies)}`;
}

/** For each namespace the plan removes, the answers that answer all of its questions. */
function namespaceAnswerLines(result: MigrationCommandResult): readonly { label: string }[] {
  const added = result.addedNamespaces ?? [];
  return (result.removedNamespaces ?? []).map(({ namespaceId, answeredBy }) => {
    const deleteFlag = statementFlag({ verb: 'delete', text: namespaceId });
    const rename =
      added.length === 0
        ? ''
        : `, or ${added.map((target) => statementFlag({ verb: 'rename', text: `${namespaceId}:${target}` })).join(' or ')} if it was renamed`;
    return {
      label: `every question about namespace "${namespaceId}": ${deleteFlag}${rename}${answeredBy === undefined ? '' : ' (answered)'}`,
    };
  });
}

/** The entries a dry run lists, one group per answer: a `--delete` answers every operation of its subject, an `--allow` one operation. */
function answerGroups<TEntry extends { readonly text: string; readonly operationIndex: number }>(
  entries: readonly { readonly entry: TEntry; readonly verb: 'delete' | 'allow' }[],
): readonly {
  readonly verb: 'delete' | 'allow';
  readonly text: string;
  readonly entries: readonly TEntry[];
}[] {
  const groups = new Map<string, { verb: 'delete' | 'allow'; text: string; entries: TEntry[] }>();
  entries.forEach(({ entry, verb }, index) => {
    const key = verb === 'delete' ? `delete ${entry.text}` : `allow ${index}`;
    const group = groups.get(key) ?? { verb, text: entry.text, entries: [] };
    group.entries.push(entry);
    groups.set(key, group);
  });
  return [...groups.values()];
}

/**
 * The questions an apply would ask, as a dry run lists them: each operation that would lose data,
 * answered by `--delete` or `--rename`, and each that would change access, answered by `--allow`.
 */
function questionBlocks(result: MigrationCommandResult): readonly Block[] {
  const asks = (setting: DataProtectionKey) => result.permitted?.includes(setting) !== true;
  const entries = [
    ...(asks('dataLoss') ? (result.dataLoss ?? []) : []).map((entry) => ({
      entry,
      verb: 'delete' as const,
    })),
    ...(asks('accessWidening') ? (result.accessChanges ?? []) : []).map((entry) => ({
      entry,
      verb: 'allow' as const,
    })),
  ];
  if (entries.length === 0) {
    return [];
  }
  return [
    {
      kind: 'tree',
      roots: [
        {
          label: 'An apply asks about',
          children: [
            ...answerGroups(entries).map(({ entries: answered, verb, text }) => ({
              label: `${labelsText(answered.map((entry) => result.plan.operations[entry.operationIndex]?.label ?? 'an operation'))}: ${statementFlag({ verb, text })}${answered.some((entry) => entry.answered) ? ' (answered)' : ''}`,
            })),
            ...namespaceAnswerLines(result),
          ],
        },
      ],
    },
  ];
}

function planBlocks(
  result: MigrationCommandResult,
  invocation: CliInvocation,
  migrationPlan: MigrationPlanArguments | undefined,
  configuredExtensionIds: ReadonlySet<string>,
  undeclaredObjects: UndeclaredObjects,
): readonly Block[] {
  const planned = result.plannedAdvanceRef;
  return [
    { kind: 'summary', status: 'ok', text: planSummaryText(result) },
    ...operationBlocks(result),
    ...temporaryValueBlocks(result, invocation, migrationPlan),
    ...appliedStatementBlocks(result.appliedStatements ?? []),
    ...questionBlocks(result),
    ...leftoverSignatureBlocks(
      result.signaturesToRemove,
      'would remove',
      configuredExtensionIds,
      invocation,
      undeclaredObjects,
    ),
    {
      kind: 'fields',
      rows: [
        {
          label: 'destination',
          value: [{ text: result.plan.destination.storageHash, tone: 'identifier' }],
        },
      ],
    },
    ...(planned === null || planned === undefined
      ? []
      : [
          {
            kind: 'summary' as const,
            status: 'info' as const,
            text: [
              { text: `Would advance ref "${planned.name}" → ` },
              { text: planned.hash, tone: 'identifier' as const },
            ],
          },
        ]),
    ...previewBlocks(result.plan.preview),
    {
      kind: 'summary',
      status: 'info',
      tone: 'muted',
      text: 'This is a dry run. No changes were applied.',
    },
  ];
}

/**
 * The app-space signature, for a result that carried no per-space breakdown. The
 * label names what the signature covers rather than calling it "the" signature.
 */
function fallbackSignatureBlocks(result: MigrationCommandResult): readonly Block[] {
  const signature = result.signature;
  if (signature === undefined || (result.perSpace !== undefined && result.perSpace.length > 0)) {
    return [];
  }
  return [
    {
      kind: 'fields',
      rows: [
        {
          label: 'App-space contract signature',
          value: [{ text: signature.storageHash, tone: 'identifier' }],
        },
        ...(signature.profileHash === undefined
          ? []
          : [
              {
                label: 'Profile hash',
                value: [{ text: signature.profileHash, tone: 'identifier' as const }],
              },
            ]),
      ],
    },
  ];
}

const PERMITTED_STATEMENTS = {
  dataLoss: { verb: 'delete', text: 'permits losing data, so these deletes' },
  accessWidening: {
    verb: 'allow',
    text: 'permits changing who can read or write data, so these access changes',
  },
} as const satisfies Record<DataProtectionKey, { verb: string; text: string }>;

/** Says which applied statements the database's data protection policy answered, without asking. */
function permittedStatementBlocks(result: MigrationCommandResult): readonly Block[] {
  const verbs = new Set((result.appliedStatements ?? []).map(({ verb }) => verb));
  return (result.permitted ?? []).flatMap((setting) => {
    const { verb, text } = PERMITTED_STATEMENTS[setting];
    return verbs.has(verb)
      ? [
          {
            kind: 'summary' as const,
            status: 'info' as const,
            text: `This database's data protection policy ${text} were applied without asking.`,
          },
        ]
      : [];
  });
}

function applyBlocks(
  result: MigrationCommandResult,
  invocation: CliInvocation,
  migrationPlan: MigrationPlanArguments | undefined,
  configuredExtensionIds: ReadonlySet<string>,
  undeclaredObjects: UndeclaredObjects,
): readonly Block[] {
  const advanced = result.advancedRef;
  return [
    { kind: 'summary', status: 'ok', text: applySummaryText(result) },
    ...operationBlocks(result),
    ...temporaryValueBlocks(result, invocation, migrationPlan),
    ...appliedStatementBlocks(result.appliedStatements ?? []),
    ...permittedStatementBlocks(result),
    ...fallbackSignatureBlocks(result),
    ...leftoverSignatureBlocks(
      result.removedSignatures,
      'removed',
      configuredExtensionIds,
      invocation,
      undeclaredObjects,
    ),
    ...leftoverSignatureBlocks(
      result.signaturesNotRemoved,
      'not removed after apply',
      configuredExtensionIds,
      invocation,
    ),
    ...(advanced === null || advanced === undefined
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
  ];
}

/**
 * What a `db init` / `db update` result looks like in human mode. Printed commands repeat
 * `invocation`, and a printed `migration plan` is `migrationPlan`, which `db init`
 * does not give. Only `db update` drops what no contract declares. Not every drop is `destructive`:
 * dropping an enum type loses no data and is `widening`. No drop is `additive`.
 */
export function migrationResultBlocks(
  result: MigrationCommandResult,
  invocation: CliInvocation,
  migrationPlan: MigrationPlanArguments | undefined,
  configuredExtensionIds: ReadonlySet<string>,
  command: 'db init' | 'db update',
): readonly Block[] {
  const undeclaredObjects = ((): UndeclaredObjects => {
    if (command === 'db init') return 'dropped-by-a-later-update';
    return result.plan.operations.some(({ operationClass }) => operationClass !== 'additive')
      ? 'dropped-by-this-run'
      : 'none-found';
  })();
  return result.mode === 'plan'
    ? planBlocks(result, invocation, migrationPlan, configuredExtensionIds, undeclaredObjects)
    : applyBlocks(result, invocation, migrationPlan, configuredExtensionIds, undeclaredObjects);
}

/** Where the user goes next, as typed actions rather than trailing prose. */
export function migrationResultNextActions(
  result: MigrationCommandResult,
  invocation: CliInvocation,
  applyCommand: string,
): readonly NextAction[] {
  return result.mode === 'plan'
    ? [runCommandAction('Apply the planned operations', applyCommand)]
    : [
        runCommandAction(
          result.perSpace !== undefined && result.perSpace.length === 1
            ? 'Confirm the space is up to date'
            : 'Confirm every space is up to date',
          cliCommand(invocation, 'migration status'),
        ),
      ];
}
