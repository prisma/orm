/**
 * Resolves a user-supplied contract reference to an on-disk contract JSON (snapshot store or emitted contract), shared by db sign and db update --to.
 */

import { readFile } from 'node:fs/promises';
import type { PrismaConfig } from '@internal/config/config-types';
import { convertContractDocument } from '@internal/contract/format-version';
import {
  contractSnapshotDir,
  readContractSnapshotJson,
} from '@internal/migration-tools/contract-snapshot-store';
import {
  errorContractDeserializationFailed,
  MigrationToolsError,
} from '@internal/migration-tools/errors';
import {
  isReservedContractRef,
  type MigrationDirResolution,
  parseContractRef,
} from '@internal/migration-tools/ref-resolution';
import type { NamedRef } from '@internal/migration-tools/refs';
import { blindCast, castAs } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { notOk, ok, type Result } from '@internal/utils/result';
import type { NonExhaustive } from '@internal/utils/types';
import { join } from 'pathe';
import {
  CliStructuredError,
  errorFileNotFound,
  errorRuntime,
  errorUnexpected,
  mapRefResolutionError,
} from '../../utils/cli-errors';
import {
  RECORDED_CONTRACT_REF_FORMS,
  reservedContractRefRefusal,
} from '../../utils/contract-ref-forms';
import { chooseAction, runCommandAction } from '../../utils/next-actions';
import { snapshotVerifierFor } from '../../utils/snapshot-content-verification';
import { errorFromCaught, readFailureReportedAsItself } from './caught-errors';
import { buildReadAggregate } from './contract-space-aggregate-loader';

function isEnoent(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

interface ResolveContractRefToSnapshotBaseOptions {
  readonly config: PrismaConfig;
  readonly migrationsDir: string;
  /** What a path to a migration directory in `refInput` is resolved against. */
  readonly migrationDirResolution: MigrationDirResolution;
  /** User-supplied contract reference (hash, prefix, ref name, migration directory name or path, or <dir>^). */
  readonly refInput: string;
  /** How errors name the argument that carried `refInput`, for example `--to`. */
  readonly argument: string;
}

/**
 * `fallbackToEmitted` decides what happens when no migration bundle ends at the resolved hash:
 * true (db sign) falls back to the emitted contract when its storage hash matches; false
 * (db update --to) fails, because the argument must name a migration destination.
 */
export type ResolveContractRefToSnapshotOptions = ResolveContractRefToSnapshotBaseOptions &
  (
    | {
        readonly fallbackToEmitted: true;
        /** Absolute path of the emitted contract.json, the fallback source. */
        readonly contractPathAbsolute: string;
      }
    | { readonly fallbackToEmitted: false }
  );

export interface ResolveContractRefToSnapshotSuccess {
  readonly hash: string;
  readonly contractJson: Record<string, unknown>;
  /** snapshot → join(contractSnapshotDir(migrationsDir, hash), 'contract.json'); emitted → contractPathAbsolute. */
  readonly contractJsonPath: string;
  readonly source: NonExhaustive<'snapshot' | 'emitted'>;
  /** The ref the input named, with everything it declares; absent when the input named no ref. */
  readonly ref?: NamedRef;
}

function reservedRefRefusal(options: ResolveContractRefToSnapshotOptions) {
  const { refInput: input, argument } = options;
  const accepted = `${options.fallbackToEmitted ? 'a contract' : 'a migration destination'} recorded in the migrations directory`;
  return reservedContractRefRefusal({
    input,
    argument,
    accepted,
    forms: RECORDED_CONTRACT_REF_FORMS,
    nextActions: [
      chooseAction(`Name ${accepted}, or omit ${argument} to use the emitted contract.`),
    ],
  });
}

export async function resolveContractRefToSnapshot(
  options: ResolveContractRefToSnapshotOptions,
): Promise<Result<ResolveContractRefToSnapshotSuccess, CliStructuredError>> {
  if (isReservedContractRef(options.refInput)) {
    return notOk(mapRefResolutionError(reservedRefRefusal(options)));
  }
  try {
    const loaded = await buildReadAggregate(options.config, {
      migrationsDir: options.migrationsDir,
    });
    if (!loaded.ok) {
      return notOk(loaded.failure);
    }
    const graph = loaded.value.aggregate.app.graph();
    const bundles = loaded.value.aggregate.app.packages;
    const refs = loaded.value.aggregate.app.refs;
    const refResult = parseContractRef(options.refInput, {
      graph,
      refs,
      migrationDirResolution: options.migrationDirResolution,
    });
    if (!refResult.ok) {
      return notOk(mapRefResolutionError(refResult.failure));
    }
    const targetHash = refResult.value.hash;
    const { provenance } = refResult.value;
    const refEntry = provenance.kind === 'ref' ? refs[provenance.refName] : undefined;
    const namedRef =
      provenance.kind === 'ref' && refEntry !== undefined
        ? { name: provenance.refName, ...refEntry }
        : undefined;
    const matchingBundle = bundles.find((p) => p.metadata.to === targetHash);
    if (matchingBundle) {
      const contractJson = blindCast<
        Record<string, unknown>,
        'contract snapshot store entries are JSON objects written by writeContractSnapshot'
      >(
        await readContractSnapshotJson(
          options.migrationsDir,
          targetHash,
          snapshotVerifierFor(options.config),
        ),
      );
      return ok({
        hash: targetHash,
        contractJson,
        contractJsonPath: join(
          contractSnapshotDir(options.migrationsDir, targetHash),
          'contract.json',
        ),
        source: 'snapshot',
        ...ifDefined('ref', namedRef),
      });
    }
    if (!options.fallbackToEmitted) {
      return notOk(
        errorUnexpected(
          `No migration bundle found for ${options.argument} "${options.refInput}" (resolved hash: ${targetHash})`,
          {
            why: `The ref resolved successfully but no on-disk migration package has a destination (\`to\`) hash matching ${targetHash}.`,
            nextActions: [
              chooseAction(
                'Provide a ref or hash that corresponds to an existing migration package',
              ),
              runCommandAction('Or see available migrations', '{bin} migration list'),
            ],
          },
        ),
      );
    }
    let defaultRaw: string;
    try {
      defaultRaw = await readFile(options.contractPathAbsolute, 'utf-8');
    } catch (error) {
      if (isEnoent(error)) {
        return notOk(
          errorFileNotFound(options.contractPathAbsolute, {
            why: `Contract file not found at ${options.contractPathAbsolute}`,
            nextActions: [runCommandAction('Generate the contract first', '{bin} contract emit')],
            cause: error,
          }),
        );
      }
      return notOk(errorFromCaught(error, (message) => `Failed to read contract file: ${message}`));
    }
    let parsed: unknown;
    try {
      parsed = castAs<unknown>(JSON.parse(defaultRaw));
    } catch (error) {
      return notOk(
        errorContractDeserializationFailed(
          options.contractPathAbsolute,
          error instanceof Error ? error.message : String(error),
          { cause: error },
        ),
      );
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return notOk(
        errorContractDeserializationFailed(
          options.contractPathAbsolute,
          `expected a JSON object, got ${parsed === null ? 'null' : Array.isArray(parsed) ? 'an array' : `a ${typeof parsed}`}`,
        ),
      );
    }
    const defaultContract = {
      ...convertContractDocument(parsed, { path: options.contractPathAbsolute }),
    };
    const storage = defaultContract['storage'];
    const storageHash =
      storage !== null && typeof storage === 'object'
        ? blindCast<Record<string, unknown>, 'narrowed to a non-null object by the check above'>(
            storage,
          )['storageHash']
        : undefined;
    if (storageHash === targetHash) {
      return ok({
        hash: targetHash,
        contractJson: defaultContract,
        contractJsonPath: options.contractPathAbsolute,
        source: 'emitted',
        ...ifDefined('ref', namedRef),
      });
    }
    return notOk(
      errorRuntime(
        'MIGRATION.SNAPSHOT_MISSING',
        `No contract file found for hash "${targetHash}"`,
        {
          why: `Resolved contract reference "${options.refInput}" to hash "${targetHash}" but no migration produces that hash and the emitted contract does not match.`,
          nextActions: [
            chooseAction(
              'Ensure the target contract exists on disk — either as a migration endpoint or as the emitted contract.json.',
            ),
          ],
          meta: { input: options.refInput, storageHash: targetHash },
        },
      ),
    );
  } catch (error) {
    const asItself = readFailureReportedAsItself(error);
    if (asItself !== undefined) return notOk(asItself);
    if (MigrationToolsError.is(error)) {
      return notOk(error);
    }
    if (CliStructuredError.is(error)) {
      return notOk(error);
    }
    throw error;
  }
}
