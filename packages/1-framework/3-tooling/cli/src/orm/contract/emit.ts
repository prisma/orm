import { ormConfigSection } from '@internal/config-loader';
import { ifDefined } from '@internal/utils/defined';
import type { Block, Presentations } from '@prisma/cli-engine';
import { flag } from '@prisma/cli-engine';
import { ok } from '@prisma/cli-engine/protocol';
import { dirname, relative, resolve } from 'pathe';
import type { RewrittenAppSnapshot } from '../../control-api/operations/app-snapshot-profile';
import { executeContractEmit as executeContractEmitOperation } from '../../control-api/operations/contract-emit';
import { sourceWarningDiagnostic } from '../../control-api/operations/load-contract-source';
import { valueLines } from '../data-lines';
import { defineOrmCommand } from '../define-command';
import { controlProgressReporter } from '../progress';

interface EmitDocument {
  readonly ok: true;
  readonly storageHash: string;
  readonly executionHash?: string;
  readonly profileHash: string;
  readonly outDir: string;
  readonly files: { readonly json: string; readonly dts: string };
  readonly pinnedFiles: readonly { readonly spaceId: string; readonly path: string }[];
  readonly rewrittenAppSnapshot?: RewrittenAppSnapshot;
  readonly timings: { readonly total: number };
}

function hashRows(document: EmitDocument): Block {
  return {
    kind: 'fields',
    rows: [
      { label: 'storageHash', value: [{ text: document.storageHash, tone: 'identifier' }] },
      ...(document.executionHash === undefined
        ? []
        : [
            {
              label: 'executionHash',
              value: [{ text: document.executionHash, tone: 'identifier' as const }],
            },
          ]),
      { label: 'profileHash', value: [{ text: document.profileHash, tone: 'identifier' }] },
    ],
  };
}

function rewrittenAppSnapshotBlocks(snapshot: RewrittenAppSnapshot, cwd: string): Block[] {
  return [
    {
      kind: 'summary',
      status: 'ok',
      text: 'Updated the required capabilities and profile hash in the app snapshot of this contract. Commit it: db migrate --to <ref> signs databases with it.',
    },
    {
      kind: 'fields',
      rows: [
        { label: 'snapshot', value: relative(cwd, snapshot.dir) },
        {
          label: 'old profileHash',
          value: [{ text: snapshot.previousProfileHash, tone: 'identifier' }],
        },
      ],
    },
  ];
}

function emitPresentations(inputs: {
  readonly document: EmitDocument;
  readonly cwd: string;
}): Presentations {
  const { document, cwd } = inputs;
  return {
    next: () => [],
    human: (): readonly Block[] => [
      {
        kind: 'fields',
        rail: true,
        rows: [
          { label: 'contract', value: relative(cwd, document.files.json) },
          { label: 'types', value: relative(cwd, document.files.dts) },
        ],
      },
      { kind: 'summary', status: 'ok', text: 'Emitted contract.json and contract.d.ts' },
      hashRows(document),
      ...(document.pinnedFiles.length === 0
        ? []
        : [
            {
              kind: 'fields' as const,
              rows: document.pinnedFiles.map(({ spaceId, path }) => ({
                label: `space ${spaceId}`,
                value: relative(cwd, path),
              })),
            },
          ]),
      ...(document.rewrittenAppSnapshot === undefined
        ? []
        : rewrittenAppSnapshotBlocks(document.rewrittenAppSnapshot, cwd)),
    ],
    stdout: () =>
      valueLines([
        relative(cwd, document.files.json),
        relative(cwd, document.files.dts),
        ...document.pinnedFiles.map(({ path }) => relative(cwd, path)),
        ...(document.rewrittenAppSnapshot === undefined
          ? []
          : [relative(cwd, document.rewrittenAppSnapshot.dir)]),
      ]),
    json: () => document,
  };
}

export interface ContractEmitCommandDeps {
  readonly executeContractEmit: typeof executeContractEmitOperation;
}

export function createContractEmitCommand({ executeContractEmit }: ContractEmitCommandDeps) {
  return defineOrmCommand({
    help: {
      summary: 'Emit your contract artifacts',
      description:
        'Reads your contract source (TypeScript or Prisma schema) and emits\n' +
        'contract.json and contract.d.ts. The contract.json contains the canonical\n' +
        'contract structure, and contract.d.ts provides TypeScript types for\n' +
        'type-safe query building. Without --output-path, it also writes each\n' +
        "composed extension pack's pinned files under migrations/<space-id>/,\n" +
        "and gives the app snapshot of this contract this contract's required\n" +
        'capabilities and profile hash when it holds others.\n' +
        'Offline — does not consult the database.',
      examples: [
        'contract emit',
        'contract emit --output-path ./generated',
        'contract emit --json',
      ],
    },
    args: {
      flags: {
        outputPath: flag.string({
          brief: 'Directory to write contract.json and contract.d.ts into',
          placeholder: 'dir',
        }),
      },
    },
    needs: { config: ormConfigSection },
    handler: async (args, ctx) => {
      const startedAt = Date.now();
      const outputPath =
        args.flags.outputPath === undefined ? undefined : resolve(ctx.cwd, args.flags.outputPath);

      const result = await executeContractEmit({
        config: ctx.config,
        cwd: ctx.cwd,
        onProgress: controlProgressReporter(ctx.report),
        signal: ctx.signal,
        ...ifDefined('outputPath', outputPath),
      });

      const diagnostics = (result.sourceWarnings ?? []).flatMap(
        (warning) => sourceWarningDiagnostic(warning, ctx.cwd) ?? [],
      );
      if (result.validationWarning !== undefined) {
        ctx.report({ kind: 'message', severity: 'warn', text: result.validationWarning });
      }

      const document: EmitDocument = {
        ok: true,
        storageHash: result.storageHash,
        ...ifDefined('executionHash', result.executionHash),
        profileHash: result.profileHash,
        outDir: dirname(result.files.json),
        files: result.files,
        pinnedFiles: result.pinnedFiles,
        ...ifDefined('rewrittenAppSnapshot', result.rewrittenAppSnapshot),
        timings: { total: Date.now() - startedAt },
      };
      ctx.report({
        kind: 'message',
        severity: 'verbose',
        text: `Total time: ${document.timings.total}ms`,
      });

      return ok(
        ctx.present({ data: document, diagnostics }, emitPresentations({ document, cwd: ctx.cwd })),
      );
    },
  });
}

export const contractEmitCommand = createContractEmitCommand({
  executeContractEmit: executeContractEmitOperation,
});
