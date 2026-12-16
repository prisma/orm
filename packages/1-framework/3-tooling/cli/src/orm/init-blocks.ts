import type { Block, Presentations, TreeNode } from '@prisma/cli-engine';
import type { NextAction } from '@prisma/cli-engine/protocol';
import {
  DB_SIGN_STEP,
  PRISMA7_LOOP_STEP,
  PRISMA7_QUICK_REFERENCE_STEP,
} from '../commands/init/output';
import { chooseAction, runCommandAction } from '../utils/next-actions';
import { DB_SIGN_COMMAND, EMIT_COMMAND } from './init-diagnostics';
import type { OrmInitOutput } from './output/init';

function fileNodes(paths: readonly string[]): readonly TreeNode[] {
  return paths.map((path) => ({ label: path, tone: 'identifier' }));
}

function scaffoldTree(document: OrmInitOutput): Block {
  const roots: TreeNode[] = [
    { label: 'written', tone: 'heading', children: fileNodes(document.filesWritten) },
  ];
  if (document.filesDeleted.length > 0) {
    roots.push({
      label: 'removed (stale artifacts and retired skill directories)',
      tone: 'heading',
      children: fileNodes(document.filesDeleted),
    });
  }
  if (document.filesRenamed.length > 0) {
    roots.push({
      label: 'renamed',
      tone: 'heading',
      children: document.filesRenamed.map(
        (entry): TreeNode => ({ label: `${entry.from} → ${entry.to}`, tone: 'identifier' }),
      ),
    });
  }
  const installed = document.packagesInstalled;
  if (installed.status === 'installed') {
    const moved = new Set(document.prisma7?.packagesMoved ?? []);
    const suffix = (dep: string, dev: boolean): string => {
      const notes = [...(dev ? ['dev'] : []), ...(moved.has(dep) ? ['Prisma 7'] : [])];
      return notes.length === 0 ? dep : `${dep} (${notes.join(', ')})`;
    };
    roots.push({
      label: 'installed',
      tone: 'heading',
      children: [
        ...installed.deps.map(
          (dep): TreeNode => ({ label: suffix(dep, false), tone: 'identifier' }),
        ),
        ...installed.devDeps.map(
          (dep): TreeNode => ({ label: suffix(dep, true), tone: 'identifier' }),
        ),
      ],
    });
  }
  return { kind: 'tree', roots };
}

/** The scaffold's follow-up steps, as next actions. */
export function buildInitNextActions(inputs: {
  readonly contractEmitted: boolean;
  readonly schemaPath: string;
  readonly prisma7: { readonly clientMoved: boolean } | null;
}): readonly NextAction[] {
  const actions: NextAction[] = [
    chooseAction('Set DATABASE_URL in your environment (export it or add it to .env)'),
  ];
  if (!inputs.contractEmitted) {
    actions.push(runCommandAction('Emit the contract', EMIT_COMMAND));
  }
  if (inputs.prisma7 !== null) {
    actions.push(runCommandAction(DB_SIGN_STEP, DB_SIGN_COMMAND));
    actions.push({
      kind: 'edit-file',
      label: 'Move your routes one at a time to the Prisma 8 client in src/prisma/db.ts',
    });
    actions.push(chooseAction(PRISMA7_LOOP_STEP));
    if (inputs.prisma7.clientMoved) {
      actions.push(
        runCommandAction('Regenerate the Prisma 7 client to match its CLI', 'prisma7 generate'),
      );
    }
    actions.push(chooseAction(PRISMA7_QUICK_REFERENCE_STEP));
    actions.push(
      runCommandAction('Set up the Prisma agent skills for your coding agent', 'prisma init'),
    );
    return actions;
  }
  actions.push({
    kind: 'edit-file',
    label: `Edit your schema at ${inputs.schemaPath}, then emit again`,
  });
  actions.push(
    chooseAction('Open prisma-8.md for a quick reference on writing your first typed query'),
  );
  actions.push(
    runCommandAction('Set up the Prisma agent skills for your coding agent', 'prisma init'),
  );
  return actions;
}

const DONE_TEXT = 'Done. Open prisma-8.md to get started.';

export function initPresentations(inputs: {
  readonly document: OrmInitOutput;
  readonly nextActions: readonly NextAction[];
}): Presentations {
  const { document } = inputs;
  return {
    stdout: () => document.filesWritten.map((value) => [value]),
    human: (): readonly Block[] => [
      {
        kind: 'fields',
        rail: true,
        rows: [
          {
            label: 'target',
            value: document.targetPackage.shortName ?? document.targetPackage.name,
          },
          { label: 'authoring', value: document.authoring },
          { label: 'schema', value: document.schemaPath },
        ],
      },
      scaffoldTree(document),
      { kind: 'summary', status: 'ok', text: DONE_TEXT },
    ],
    json: () => document,
    next: () => inputs.nextActions,
  };
}
