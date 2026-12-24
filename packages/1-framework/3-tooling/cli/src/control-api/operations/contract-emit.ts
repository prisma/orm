import { mkdir } from 'node:fs/promises';
import type { ContractSourceDiagnostic } from '@internal/config/config-types';
import type { Contract } from '@internal/contract/types';
import { emit, getEmittedArtifactPaths } from '@internal/emitter';
import { type ControlStack, createControlStack } from '@internal/framework-components/control';
import { abortable } from '@internal/utils/abortable';
import { ifDefined } from '@internal/utils/defined';
import { isInvariantError } from '@internal/utils/invariant-error';
import type { JsonObject } from '@internal/utils/json';
import { dirname, join } from 'pathe';
import { migrationsDirFor } from '../../orm/migration/paths';
import {
  errorContractConfigMissing,
  errorContractTypesModuleMissing,
} from '../../utils/cli-errors';
import { queueEmitByOutput } from '../../utils/emit-queue';
import { toExtensionInputs } from '../../utils/extension-pack-inputs';
import { publishContractArtifactPair } from '../../utils/publish-contract-artifact-pair';
import { snapshotVerifierFor } from '../../utils/snapshot-content-verification';
import { validateContractDeps } from '../../utils/validate-contract-deps';
import type {
  ContractEmitOptions,
  ContractEmitResult,
  ControlActionName,
  OnControlProgress,
} from '../types';
import { reasonOf } from './caught-errors';
import { runContractSpaceSeedPhase } from './contract-space-seed-phase';
import {
  loadContractSourceWithStack,
  requireContractConfig,
  requireSourceProvider,
  withWarningFindings,
} from './load-contract-source';
import { giveSnapshotTheEmittedProfile, type RenderedContractDts } from './snapshot-profile';
import { validateLoadedContract } from './validate-loaded-contract';

const EMIT_ACTION: ControlActionName = 'emit';

type ContractEmitDependencies = {
  readonly emit: typeof emit;
};

const defaultContractEmitDependencies: ContractEmitDependencies = { emit };

function startSpan(onProgress: OnControlProgress | undefined, spanId: string, label: string): void {
  onProgress?.({ action: EMIT_ACTION, kind: 'spanStart', spanId, label });
}

function endSpan(
  onProgress: OnControlProgress | undefined,
  spanId: string,
  outcome: 'ok' | 'error',
): void {
  onProgress?.({ action: EMIT_ACTION, kind: 'spanEnd', spanId, outcome });
}

/**
 * Canonical contract emit operation.
 *
 * This is the SINGLE publication path used by both the CLI command
 * (`prisma contract emit`) and the Vite plugin
 * (`@internal/vite-plugin-contract-emit`). New callers must go through this
 * function rather than re-implementing load → emit → publish.
 *
 * Before publishing, it writes each composed extension pack's pinned files
 * under `migrations/<space-id>/`, as `migration plan` does, so a project
 * that never plans a migration can still sign its database, and returns
 * each path it wrote there. An `outputPath` writes the contract somewhere
 * other than the project, so it writes no pinned files.
 *
 * With `updateSnapshotProfile` and no `outputPath`, it also gives the snapshot
 * stored under the emitted storage hash the emitted profile when that snapshot
 * holds another, and returns it as `rewrittenSnapshot`.
 *
 * The whole flow (load config → resolve source → emit bytes → atomic publish)
 * is serialized per output JSON path via `queueEmitByOutput`. Concurrent calls
 * for the same output line up FIFO; the user-visible outcome is "last
 * submission wins on disk" without any supersession bookkeeping. Within a
 * single emit, `publishContractArtifactPair` stages temp files, renames
 * `contract.d.ts` before `contract.json`, and attempts to restore the previous
 * pair if either rename fails — so type-only consumers never observe a
 * mismatched pair.
 *
 * @throws {CliStructuredError} on config/source/validation problems
 * @throws {DOMException} `AbortError` if cancelled via `signal`
 */
export async function executeContractEmit(
  options: ContractEmitOptions,
  dependencies: ContractEmitDependencies = defaultContractEmitDependencies,
): Promise<ContractEmitResult> {
  const {
    config,
    cwd,
    outputPath,
    updateSnapshotProfile = false,
    signal = new AbortController().signal,
    onProgress,
  } = options;
  const unlessAborted = abortable(signal);
  const contractConfig = requireContractConfig(config);

  const effectiveOutput =
    outputPath !== undefined ? join(outputPath, 'contract.json') : contractConfig.output;

  if (!effectiveOutput) {
    throw errorContractConfigMissing({
      why: 'Contract config must have output path. This should not happen if defineConfig() was used.',
    });
  }

  requireSourceProvider(contractConfig);
  const { typesModule } = contractConfig;
  if (typesModule === undefined) {
    throw errorContractTypesModuleMissing();
  }

  let outputPaths: ReturnType<typeof getEmittedArtifactPaths>;
  try {
    outputPaths = getEmittedArtifactPaths(effectiveOutput);
  } catch (error) {
    throw errorContractConfigMissing({
      why: error instanceof Error ? error.message : String(error),
    });
  }
  const { jsonPath: outputJsonPath, dtsPath: outputDtsPath } = outputPaths;

  return queueEmitByOutput(outputJsonPath, async () => {
    startSpan(onProgress, 'resolveSource', 'Resolving contract source...');
    let stack: ControlStack;
    let contract: Contract;
    let sourceWarnings: readonly ContractSourceDiagnostic[];
    try {
      stack = createControlStack(config);
      const loaded = await loadContractSourceWithStack({
        stack,
        source: contractConfig.source,
        signal,
        cwd,
      });
      if (!loaded.ok) {
        throw withWarningFindings(loaded.failure.error, loaded.failure.warnings, cwd);
      }
      ({ contract, warnings: sourceWarnings } = loaded.value);
    } catch (error) {
      endSpan(onProgress, 'resolveSource', 'error');
      throw error;
    }
    endSpan(onProgress, 'resolveSource', 'ok');

    startSpan(onProgress, 'emit', 'Emitting contract...');
    let emitResult: Awaited<ReturnType<typeof emit>>;
    let renderContractDts: (contractJson: unknown) => Promise<RenderedContractDts>;
    let familyRefusal: (contractJson: unknown) => string | undefined;
    try {
      const familyInstance = config.family.create(stack);
      const deserializedContract = validateLoadedContract({ config, familyInstance, contract });
      // The target's serializer builds the on-disk envelope, so runtime-only class fields stay out of it, and its `normalizeStorage` is the family's normal form of `storage`, given without the framework importing family code.
      const { contractSerializer } = config.target;
      const emitOptions = {
        serializeContract: (c: Contract): JsonObject => contractSerializer.serializeContract(c),
        deserializeContract: (json: Record<string, unknown>) =>
          familyInstance.deserializeContract(json),
        typesModule,
        normalizeStorage: contractSerializer.normalizeStorage,
        ...ifDefined('supportsNamespaces', config.target.supportsNamespaces),
      };
      emitResult = await unlessAborted(
        dependencies.emit(deserializedContract, stack, config.family.emission, {
          ...emitOptions,
          outputJsonPath,
        }),
      );
      const deserialized = (
        contractJson: unknown,
      ):
        | { readonly ok: true; readonly contract: Contract }
        | { readonly ok: false; readonly reason: string } => {
        try {
          return { ok: true, contract: familyInstance.deserializeContract(contractJson) };
        } catch (error) {
          if (isInvariantError(error)) throw error;
          return { ok: false, reason: reasonOf(error) };
        }
      };
      familyRefusal = (contractJson) => {
        const read = deserialized(contractJson);
        return read.ok ? undefined : read.reason;
      };
      renderContractDts = async (contractJson) => {
        const read = deserialized(contractJson);
        if (!read.ok) return read;
        try {
          const rendered = await dependencies.emit(
            read.contract,
            stack,
            config.family.emission,
            emitOptions,
          );
          return { ok: true, contractDts: rendered.contractDts };
        } catch (error) {
          if (isInvariantError(error)) throw error;
          return { ok: false, reason: reasonOf(error) };
        }
      };
    } catch (error) {
      endSpan(onProgress, 'emit', 'error');
      throw error;
    }
    endSpan(onProgress, 'emit', 'ok');

    signal.throwIfAborted();
    const migrationsDir = migrationsDirFor(config, cwd);
    const seeded =
      outputPath === undefined
        ? await unlessAborted(
            runContractSpaceSeedPhase({
              migrationsDir,
              extensions: toExtensionInputs(config.extensions ?? []),
              signal,
            }),
          )
        : { seeded: [], removed: [], notRemoved: [] };
    const pinnedFiles = seeded.seeded.flatMap(({ spaceId, writtenPaths }) =>
      writtenPaths.map((path) => ({ spaceId, path })),
    );
    await unlessAborted(mkdir(dirname(outputJsonPath), { recursive: true }));
    await publishContractArtifactPair({
      outputJsonPath,
      outputDtsPath,
      contractJson: emitResult.contractJson,
      contractDts: emitResult.contractDts,
      publicationToken: String(process.hrtime.bigint()),
    });

    const snapshotProfile =
      updateSnapshotProfile && outputPath === undefined
        ? await unlessAborted(
            giveSnapshotTheEmittedProfile({
              migrationsDir,
              storageHash: emitResult.storageHash,
              emittedContractJson: emitResult.contractJson,
              verifySnapshotContent: snapshotVerifierFor(config),
              renderContractDts,
              familyRefusal,
            }),
          )
        : undefined;

    const typePackages = validateContractDeps(
      [
        typesModule,
        ...[
          ...(stack.codecTypeImports ?? []),
          ...(stack.queryOperationTypeImports ?? []),
          ...(stack.parameterizedOutputTypeImports ?? []),
        ].map((spec) => spec.package),
      ],
      dirname(outputDtsPath),
    );

    return {
      storageHash: emitResult.storageHash,
      ...ifDefined('executionHash', emitResult.executionHash),
      profileHash: emitResult.profileHash,
      files: {
        json: outputJsonPath,
        dts: outputDtsPath,
      },
      pinnedFiles,
      removedSpaceFolders: seeded.removed,
      spaceFoldersNotRemoved: seeded.notRemoved,
      ...ifDefined(
        'rewrittenSnapshot',
        snapshotProfile?.kind === 'rewritten' ? snapshotProfile.snapshot : undefined,
      ),
      ...ifDefined(
        'snapshotLeftAlone',
        snapshotProfile?.kind === 'left-alone' ? snapshotProfile.snapshot : undefined,
      ),
      ...ifDefined('validationWarning', typePackages.warning),
      ...ifDefined(
        'missingTypePackages',
        typePackages.missing.length > 0 ? typePackages.missing : undefined,
      ),
      ...ifDefined('sourceWarnings', sourceWarnings.length > 0 ? sourceWarnings : undefined),
    };
  });
}
