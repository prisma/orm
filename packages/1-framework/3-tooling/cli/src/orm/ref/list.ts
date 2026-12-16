import { ormConfigSection } from '@internal/config-loader';
import type { DeclaredDatabasePolicies } from '@internal/framework-components/control';
import type { Block, Presentations, Text } from '@prisma/cli-engine';
import { notOk, ok } from '@prisma/cli-engine/protocol';
import type { RefListResult } from '../../control-api/operations/ref';
import { executeRefListCommand } from '../../control-api/operations/ref';
import { declaredEntries, declaredSettings, settingsText } from '../../utils/policy-settings';
import { defineOrmCommand } from '../define-command';
import { normalizeError } from '../normalize-error';
import type { MigrationRefListOutput } from '../output/ref';
import { outputSchemaSpecifier } from '../output/schema-files';
import { type RefOutput, refOf } from '../output/shapes';

const HEADING_REF = 'Ref';
const HEADING_CONTRACT = 'Contract';
const HEADING_INVARIANTS = 'Invariants';
const HEADING_POLICIES = 'Policies';

const EMPTY_MESSAGE = 'No refs defined';

function declaredPoliciesText(policies: DeclaredDatabasePolicies | undefined): string {
  return settingsText(declaredEntries(declaredSettings(policies)));
}

function refListOutput(result: RefListResult): MigrationRefListOutput {
  return {
    refs: Object.entries(result.refs)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([name, entry]) => refOf({ name, ...entry })),
  };
}

/**
 * The refs as a grid the engine sizes. The invariants and policies headings appear only
 * when a ref carries any.
 */
function refsGrid(refs: readonly RefOutput[]): Block {
  const showInvariants = refs.some((ref) => ref.invariants.length > 0);
  const showPolicies = refs.some((ref) => declaredPoliciesText(ref.policies) !== '');
  const headings: Text[] = [
    HEADING_REF,
    HEADING_CONTRACT,
    ...(showInvariants ? [HEADING_INVARIANTS] : []),
    ...(showPolicies ? [HEADING_POLICIES] : []),
  ];

  const rows = refs.map((ref) => {
    const cells: Text[] = [
      [{ text: ref.name, tone: 'ref' }],
      [{ text: ref.hash, tone: 'identifier' }],
    ];
    if (showInvariants) {
      cells.push(ref.invariants.join(', '));
    }
    if (showPolicies) {
      cells.push(declaredPoliciesText(ref.policies));
    }
    return cells;
  });

  // biome-ignore lint/plugin/no-family-vocabulary: the cli-engine block type for a grid of terminal output; `table` and `columns` are its property names
  return { kind: 'table', columns: headings, rows };
}

function listPresentations(document: MigrationRefListOutput): Presentations {
  return {
    stdout: () => document.refs.map((ref) => [ref.name, ref.hash, ref.invariants.join(',')]),
    next: () => [],
    human: (): readonly Block[] =>
      document.refs.length === 0
        ? [{ kind: 'summary', status: 'info', text: EMPTY_MESSAGE }]
        : [refsGrid(document.refs)],
    json: () => document,
  };
}

export function createRefListCommand(
  execute: typeof executeRefListCommand = executeRefListCommand,
) {
  return defineOrmCommand({
    help: {
      summary: 'List every named ref',
      description:
        'Reads migrations/app/refs/ and reports each ref with the contract hash it\n' +
        'points at and the invariants recorded against it. Offline — does not\n' +
        'consult the database.',
      examples: ['migration ref list', 'migration ref list --json'],
    },
    outputSchema: outputSchemaSpecifier('migration ref list'),
    needs: { config: ormConfigSection },
    handler: async (_args, ctx) => {
      const result = await execute({ config: ctx.config, cwd: ctx.cwd });
      if (!result.ok) {
        return notOk(normalizeError(result.failure));
      }
      const document = refListOutput(result.value);
      return ok(ctx.present({ data: document }, listPresentations(document)));
    },
  });
}

export const refListCommand = createRefListCommand();
