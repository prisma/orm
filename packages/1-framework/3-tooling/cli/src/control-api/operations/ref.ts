/**
 * Policy cores of the `ref set` / `ref delete` / `ref list` commands: resolve the reference, and write or read the refs index.
 */

import type { PrismaConfig } from '@internal/config/config-types';
import type { DeclaredDatabasePolicies } from '@internal/framework-components/control';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import {
  contractSnapshotDir,
  readContractSnapshotJson,
} from '@internal/migration-tools/contract-snapshot-store';
import { MigrationToolsError } from '@internal/migration-tools/errors';
import { isGraphNode } from '@internal/migration-tools/migration-graph';
import {
  advanceRef,
  canonicalInvariants,
  deleteRef,
  HEAD_REF_NAME,
  readExistingRef,
  readRefs,
  validateRefValue,
} from '@internal/migration-tools/ref-files';
import {
  EMPTY_CONTRACT_REF,
  isReservedContractRef,
  parseContractRef,
} from '@internal/migration-tools/ref-resolution';
import { type RefEntry, validateRefName, writeRef } from '@internal/migration-tools/refs';
import { ifDefined } from '@internal/utils/defined';
import { notOk, ok, type Result } from '@internal/utils/result';
import { join } from 'pathe';
import {
  type CliStructuredError,
  errorFileNotFound,
  errorRefSetBundleNotFound,
  errorRefSetEmptySentinel,
  errorRefSetHashNotInGraph,
  errorRuntime,
  mapRefResolutionError,
} from '../../utils/cli-errors';
import { migrationDirResolutionFor, resolveMigrationPaths } from '../../utils/command-helpers';
import {
  RECORDED_CONTRACT_REF_FORMS,
  reservedContractRefRefusal,
} from '../../utils/contract-ref-forms';
import { snapshotVerifierFor } from '../../utils/snapshot-content-verification';
import { errorFromCaught } from './caught-errors';
import { buildReadAggregate } from './contract-space-aggregate-loader';
import { type SkippedDataMigration, skippedByRef } from './skipped-data-migrations';

export interface RefSetResult {
  readonly ok: true;
  readonly ref: string;
  readonly hash: string;
  readonly invariants: readonly string[];
  readonly policies?: DeclaredDatabasePolicies;
  /** The invariants the ref named as the contract required that this ref did not, sorted. */
  readonly addedInvariants: readonly string[];
  /** The ref named as the contract, when it was one. */
  readonly fromRef?: string;
  /** The migration named as the contract, when it is data-only and a deploy to the ref does not run it. */
  readonly skippedDataMigration?: SkippedDataMigration;
}

export interface RefDeleteResult {
  readonly ok: true;
  readonly ref: string;
  readonly deleted: true;
}

export interface RefListResult {
  readonly ok: true;
  readonly refs: Record<string, RefEntry>;
}

export interface RefOperationOptions {
  readonly config: PrismaConfig;
  /** Directory the command was invoked from. */
  readonly cwd: string;
}

function cliErrorInvalidRefName(name: string): CliStructuredError {
  return errorRuntime('MIGRATION.INVALID_REF_NAME', `Invalid ref name "${name}"`, {
    why: `Ref name "${name}" does not match the required format`,
    fix: 'Ref names must be lowercase alphanumeric with hyphens or forward slashes, no `.` or `..` segments',
    meta: { ref: { name } },
  });
}

export async function executeRefSetCommand(
  name: string,
  contractInput: string,
  options: RefOperationOptions,
): Promise<Result<RefSetResult, CliStructuredError>> {
  if (!validateRefName(name)) {
    return notOk(cliErrorInvalidRefName(name));
  }
  if (isReservedContractRef(contractInput) && contractInput !== EMPTY_CONTRACT_REF) {
    return notOk(
      mapRefResolutionError(
        reservedContractRefRefusal({
          input: contractInput,
          argument: 'the contract argument',
          accepted: 'a contract recorded in the migrations directory',
          forms: RECORDED_CONTRACT_REF_FORMS,
          fix: 'Name a contract recorded in the migrations directory; `{bin} migration list` shows the migrations.',
        }),
      ),
    );
  }

  const config = options.config;
  try {
    const { migrationsDir, refsDir } = resolveMigrationPaths(config, options.cwd);
    const loaded = await buildReadAggregate(config, { migrationsDir });
    if (!loaded.ok) {
      return notOk(loaded.failure);
    }
    const graph = loaded.value.aggregate.app.graph();
    const bundles = loaded.value.aggregate.app.packages;
    const refs = loaded.value.aggregate.app.refs;

    let resolvedHash: string;
    let fromRef: string | undefined;
    let namedMigration: string | undefined;
    if (validateRefValue(contractInput)) {
      resolvedHash = contractInput;
    } else {
      const refResult = parseContractRef(contractInput, {
        graph,
        refs,
        migrationDirResolution: migrationDirResolutionFor(config, options.cwd),
      });
      if (!refResult.ok) {
        return notOk(mapRefResolutionError(refResult.failure));
      }
      resolvedHash = refResult.value.hash;
      const { provenance } = refResult.value;
      if (provenance.kind === 'ref') fromRef = provenance.refName;
      if (provenance.kind === 'migration-to') namedMigration = provenance.dirName;
    }

    if (resolvedHash === EMPTY_CONTRACT_HASH) {
      return notOk(errorRefSetEmptySentinel(contractInput, resolvedHash));
    }
    if (!isGraphNode(resolvedHash, graph)) {
      return notOk(errorRefSetHashNotInGraph(resolvedHash, [...graph.nodes].sort()));
    }

    const matchingBundle = bundles.find((bundle) => bundle.metadata.to === resolvedHash);
    if (!matchingBundle) {
      return notOk(errorRefSetBundleNotFound(resolvedHash));
    }

    const contractJsonPath = join(
      contractSnapshotDir(migrationsDir, resolvedHash),
      'contract.json',
    );
    try {
      await readContractSnapshotJson(migrationsDir, resolvedHash, snapshotVerifierFor(config));
    } catch (readError) {
      if (
        MigrationToolsError.is(readError) &&
        readError.code === 'MIGRATION.CONTRACT_SNAPSHOT_MISSING'
      ) {
        return notOk(
          errorFileNotFound(contractJsonPath, {
            why: `Migration bundle for hash ${resolvedHash} is missing its contract snapshot at ${contractJsonPath}`,
            fix: readError.fix,
          }),
        );
      }
      throw readError;
    }

    const promotion =
      fromRef === undefined
        ? { written: await advanceRef(refsDir, name, resolvedHash), addedInvariants: [] }
        : await promoteRef(refsDir, name, resolvedHash, refs[fromRef]?.invariants ?? []);
    const { written, addedInvariants } = promotion;
    const skippedDataMigration =
      namedMigration === undefined || name === HEAD_REF_NAME
        ? undefined
        : skippedByRef(loaded.value.aggregate.app, namedMigration, {
            name,
            invariants: written.invariants,
          });
    return ok({
      ok: true as const,
      ref: name,
      hash: written.hash,
      invariants: written.invariants,
      ...ifDefined('policies', written.policies),
      addedInvariants,
      ...ifDefined('fromRef', fromRef),
      ...ifDefined('skippedDataMigration', skippedDataMigration),
    });
  } catch (error) {
    return notOk(errorFromCaught(error, (message) => message));
  }
}

/**
 * Points ref `name` at `hash` and adds the invariants the other ref requires, so a promotion never drops a data change either ref requires. Keeps the ref's policies.
 */
async function promoteRef(
  refsDir: string,
  name: string,
  hash: string,
  fromInvariants: readonly string[],
): Promise<{ readonly written: RefEntry; readonly addedInvariants: readonly string[] }> {
  const existing = await readExistingRef(refsDir, name);
  const required = existing?.invariants ?? [];
  const addedInvariants = canonicalInvariants(fromInvariants).filter(
    (id) => !required.includes(id),
  );
  const written: RefEntry = {
    ...existing,
    hash,
    invariants: canonicalInvariants([...required, ...addedInvariants]),
  };
  await writeRef(refsDir, name, written);
  return { written, addedInvariants };
}

export async function executeRefDeleteCommand(
  name: string,
  options: RefOperationOptions,
): Promise<Result<RefDeleteResult, CliStructuredError>> {
  try {
    const { refsDir } = resolveMigrationPaths(options.config, options.cwd);
    await deleteRef(refsDir, name);
    return ok({ ok: true as const, ref: name, deleted: true as const });
  } catch (error) {
    return notOk(errorFromCaught(error, (message) => message));
  }
}

export async function executeRefListCommand(
  options: RefOperationOptions,
): Promise<Result<RefListResult, CliStructuredError>> {
  try {
    const { refsDir } = resolveMigrationPaths(options.config, options.cwd);
    const refs = await readRefs(refsDir);
    return ok({ ok: true as const, refs });
  } catch (error) {
    return notOk(errorFromCaught(error, (message) => message));
  }
}
