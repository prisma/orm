import { ormConfigSection } from '@internal/config-loader';
import { ifDefined } from '@internal/utils/defined';
import type { Block, Presentations } from '@prisma/cli-engine';
import { flag } from '@prisma/cli-engine';
import { type Diagnostic, ok } from '@prisma/cli-engine/protocol';
import { relative, resolve } from 'pathe';
import { executeContractEmit as executeContractEmitOperation } from '../../control-api/operations/contract-emit';
import { sourceWarningDiagnostic } from '../../control-api/operations/load-contract-source';
import type { RewrittenSnapshot, SnapshotLeftAlone } from '../../control-api/types';
import { configuredExtensionIdsOf } from '../../utils/leftover-extension';
import { chooseAction } from '../../utils/next-actions';
import { cliInvocation } from '../../utils/printed-command';
import { defineOrmCommand } from '../define-command';
import type { ContractEmitOutput } from '../output/contract';
import { outputSchemaSpecifier } from '../output/schema-files';
import { controlProgressReporter } from '../progress';
import {
  removedSpaceFolderBlocks,
  spaceFolderNotRemovedDiagnostic,
} from '../removed-space-folders';

type EmitDocument = ContractEmitOutput;

/** The packages `contract.d.ts` imports types from that are not installed, as a finding, with the packages in `meta`. */
function typePackagesMissingDiagnostic(packages: readonly string[]): Diagnostic {
  return {
    code: 'CONTRACT.TYPE_PACKAGES_MISSING',
    severity: 'warn',
    summary: 'contract.d.ts imports types from packages that are not installed',
    why: `The packages are ${packages.join(', ')}. TypeScript cannot read the contract's types until they are installed.`,
    nextActions: [{ kind: 'user-choice', label: 'Install them with your package manager' }],
    meta: { packages: [...packages] },
  };
}

function hashRows({ contract }: EmitDocument): Block {
  return {
    kind: 'fields',
    rows: [
      { label: 'storageHash', value: [{ text: contract.storageHash, tone: 'identifier' }] },
      ...(contract.executionHash === undefined
        ? []
        : [
            {
              label: 'executionHash',
              value: [{ text: contract.executionHash, tone: 'identifier' as const }],
            },
          ]),
      { label: 'profileHash', value: [{ text: contract.profileHash, tone: 'identifier' }] },
    ],
  };
}

function rewrittenSnapshotOf({
  dir,
  previousProfileHash,
  profileHash,
}: RewrittenSnapshot): NonNullable<EmitDocument['rewrittenSnapshot']> {
  return { path: dir, previousProfileHash, profileHash };
}

function rewrittenSnapshotBlocks(
  snapshot: NonNullable<EmitDocument['rewrittenSnapshot']>,
  cwd: string,
): Block[] {
  return [
    {
      kind: 'summary',
      status: 'ok',
      text: 'Updated the required capabilities and profile hash in the snapshot of this contract. Commit it: db migrate --to <ref> signs databases with it.',
    },
    {
      kind: 'fields',
      rows: [
        { label: 'snapshot', value: relative(cwd, snapshot.path) },
        {
          label: 'old profileHash',
          value: [{ text: snapshot.previousProfileHash, tone: 'identifier' }],
        },
      ],
    },
  ];
}

const BRING_SNAPSHOT_UP_TO_DATE =
  "Bring the snapshot to this release's form, with the upgrade guide's steps for the release it was written by, or restore it from version control, then run contract emit again.";
const RESTORE_SNAPSHOT = 'Restore the snapshot from version control, then run contract emit again.';

function snapshotRepair(kind: SnapshotLeftAlone['kind']): string {
  switch (kind) {
    case 'no-profile':
    case 'fails-validation':
      return BRING_SNAPSHOT_UP_TO_DATE;
    default:
      return RESTORE_SNAPSHOT;
  }
}

function snapshotLeftAloneWarning(left: SnapshotLeftAlone, cwd: string): Diagnostic {
  const snapshot = relative(cwd, left.dir);
  const readers = left.refusedByReaders
    ? 'Commands that read the snapshot, such as db migrate --to <ref>, refuse it.'
    : 'Commands that read the snapshot, such as db migrate --to <ref>, read it as it is and sign new databases with its profile, not the emitted one.';
  return {
    code: 'MIGRATION.CONTRACT_SNAPSHOT_PROFILE_NOT_UPDATED',
    severity: 'warn',
    summary: `contract emit did not give the snapshot ${snapshot} the emitted required capabilities and profile hash`,
    why: `${left.reason} ${readers}`,
    nextActions: [chooseAction(snapshotRepair(left.kind))],
    meta: { snapshot, kind: left.kind, reason: left.reason },
  };
}

function emitPresentations(inputs: {
  readonly document: EmitDocument;
  readonly cwd: string;
  readonly configuredExtensionIds: ReadonlySet<string>;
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
      ...removedSpaceFolderBlocks(
        document.removedSpaceFolders ?? [],
        cwd,
        inputs.configuredExtensionIds,
      ),
      ...(document.rewrittenSnapshot === undefined
        ? []
        : rewrittenSnapshotBlocks(document.rewrittenSnapshot, cwd)),
    ],
    stdout: () =>
      [
        relative(cwd, document.files.json),
        relative(cwd, document.files.dts),
        ...document.pinnedFiles.map(({ path }) => relative(cwd, path)),
        ...(document.rewrittenSnapshot === undefined
          ? []
          : [relative(cwd, document.rewrittenSnapshot.path)]),
      ].map((value) => [value]),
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
        "and gives the snapshot of this contract this contract's required\n" +
        'capabilities and profile hash when it holds others.\n' +
        'Offline — does not consult the database.',
      examples: [
        'contract emit',
        'contract emit --output-path ./generated',
        'contract emit --json',
      ],
    },
    outputSchema: outputSchemaSpecifier('contract emit'),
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
        updateSnapshotProfile: true,
        ...ifDefined('outputPath', outputPath),
      });

      const diagnostics: Diagnostic[] = [
        ...(result.sourceWarnings ?? []).flatMap(
          (warning) => sourceWarningDiagnostic(warning, ctx.cwd) ?? [],
        ),
        ...(result.snapshotLeftAlone === undefined
          ? []
          : [snapshotLeftAloneWarning(result.snapshotLeftAlone, ctx.cwd)]),
        ...result.spaceFoldersNotRemoved.map((folder) =>
          spaceFolderNotRemovedDiagnostic(
            folder,
            ctx.cwd,
            configuredExtensionIdsOf(ctx.config.extensions),
            cliInvocation(ctx, undefined),
          ),
        ),
      ];
      if (result.missingTypePackages !== undefined) {
        diagnostics.push(typePackagesMissingDiagnostic(result.missingTypePackages));
      }

      const document: EmitDocument = {
        contract: {
          storageHash: result.storageHash,
          ...ifDefined('executionHash', result.executionHash),
          profileHash: result.profileHash,
        },
        files: { json: result.files.json, dts: result.files.dts },
        pinnedFiles: result.pinnedFiles.map(({ spaceId, path }) => ({ spaceId, path })),
        ...(result.removedSpaceFolders.length === 0
          ? {}
          : {
              removedSpaceFolders: result.removedSpaceFolders.map(({ spaceId, path }) => ({
                spaceId,
                path,
              })),
            }),
        ...ifDefined(
          'rewrittenSnapshot',
          result.rewrittenSnapshot === undefined
            ? undefined
            : rewrittenSnapshotOf(result.rewrittenSnapshot),
        ),
      };
      ctx.report({
        kind: 'message',
        severity: 'verbose',
        text: `Total time: ${Date.now() - startedAt}ms`,
      });

      return ok(
        ctx.present(
          { data: document, diagnostics },
          emitPresentations({
            document,
            cwd: ctx.cwd,
            configuredExtensionIds: configuredExtensionIdsOf(ctx.config.extensions),
          }),
        ),
      );
    },
  });
}

export const contractEmitCommand = createContractEmitCommand({
  executeContractEmit: executeContractEmitOperation,
});
