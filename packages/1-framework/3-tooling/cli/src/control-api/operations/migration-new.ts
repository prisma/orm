/**
 * Policy core of `migration new`: scaffolds a migration package with a `migration.ts` stub for manual authoring.
 */

import { readFile } from 'node:fs/promises';
import type { PrismaConfig } from '@internal/config/config-types';
import type { Contract } from '@internal/contract/types';
import { APP_SPACE_ID, createControlStack } from '@internal/framework-components/control';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import {
  contractSnapshotDir,
  snapshotsImportPathFrom,
  writeContractSnapshot,
} from '@internal/migration-tools/contract-snapshot-store';
import { computeMigrationHash } from '@internal/migration-tools/hash';
import { writeMigrationPackage } from '@internal/migration-tools/io';
import type { MigrationMetadata } from '@internal/migration-tools/metadata';
import { formatMigrationDirName } from '@internal/migration-tools/migration-reading';
import { writeMigrationTs } from '@internal/migration-tools/migration-writing';
import {
  EMPTY_CONTRACT_REF,
  isReservedContractRef,
} from '@internal/migration-tools/ref-resolution';
import { ifDefined } from '@internal/utils/defined';
import { notOk, ok, type Result } from '@internal/utils/result';
import { join, relative } from 'pathe';
import {
  type CliStructuredError,
  errorContractNotInGraph,
  errorRuntime,
  errorTargetMigrationNotSupported,
} from '../../utils/cli-errors';
import {
  contractTypesModuleOf,
  getTargetMigrations,
  migrationDirResolutionFor,
  migrationModuleOf,
  resolveContractPath,
  resolveMigrationPaths,
} from '../../utils/command-helpers';
import { contractValidationMeta } from '../../utils/contract-validation-meta';
import { assertFrameworkComponentsCompatible } from '../../utils/framework-components';
import { chooseAction, runCommandAction } from '../../utils/next-actions';
import { CONTRACT_PLACEHOLDER, cliCommand, cliInvocation } from '../../utils/printed-command';
import { snapshotVerifierFor } from '../../utils/snapshot-content-verification';
import { shellQuoted } from '../statements/statement-flag';
import type { ControlClient } from '../types';
import { errorFromCaught, readFailureReportedAsItself } from './caught-errors';
import {
  loadContractSpaceAggregateForCli,
  refusePackageCorruptionOnAggregate,
} from './contract-space-aggregate-loader';
import { planSpaceOf, resolveDefaultOriginHash, resolveExplicitOrigin } from './plan-resolution';
import { renderSnapshotDeclarations } from './snapshot-declarations';

export interface MigrationNewOptions {
  readonly config: PrismaConfig;
  /** Directory the command was invoked from. */
  readonly cwd: string;
  /** The `--config` the command was given, which the commands its errors print repeat. */
  readonly configPath?: string;
  readonly name?: string;
  readonly from?: string;
  /** Renders the declarations of the destination snapshot from its `contract.json`. */
  readonly client: Pick<ControlClient, 'renderContractDts'>;
}

export interface MigrationNewResult {
  readonly ok: true;
  readonly dir: string;
  readonly from: string | null;
  readonly to: string;
  readonly summary: string;
}

export async function executeMigrationNewCommand(
  options: MigrationNewOptions,
): Promise<Result<MigrationNewResult, CliStructuredError>> {
  const config = options.config;
  const cwd = options.cwd;
  const invocation = cliInvocation({ cwd, configPath: options.configPath, config }, undefined);
  const emit = cliCommand(invocation, 'contract emit');
  const migrationModule = migrationModuleOf(config);
  if (!migrationModule.ok) {
    return migrationModule;
  }
  const typesModule = contractTypesModuleOf(config);
  if (!typesModule.ok) {
    return typesModule;
  }
  const { migrationsDir, appMigrationsDir, appMigrationsRelative } = resolveMigrationPaths(
    config,
    cwd,
  );

  // Construct the family instance up-front so the on-disk contract read
  // below crosses the serializer seam (`familyInstance.deserializeContract`)
  // at the read site, not somewhere downstream. See TML-2536.
  const stack = createControlStack(config);
  const familyInstance = config.family.create(stack);
  const controlAdapter = config.adapter.create(stack);

  const contractPathAbsolute = resolveContractPath(config);

  let contractJsonContent: string;
  try {
    contractJsonContent = await readFile(contractPathAbsolute, 'utf-8');
  } catch (error) {
    if (error instanceof Error && (error as { code?: string }).code === 'ENOENT') {
      return notOk(
        errorRuntime('CLI.FILE_NOT_FOUND', `Contract file not found at ${contractPathAbsolute}`, {
          why: `Contract file not found at ${contractPathAbsolute}`,
          nextActions: [runCommandAction('Generate the contract first', emit)],
        }),
      );
    }
    throw error;
  }

  let parsedContract: unknown;
  let toContract: Contract;
  try {
    parsedContract = JSON.parse(contractJsonContent);
    toContract = familyInstance.deserializeContract(parsedContract);
  } catch (error) {
    const asItself = readFailureReportedAsItself(error, contractPathAbsolute);
    if (asItself !== undefined) return notOk(asItself);
    return notOk(
      errorRuntime('MIGRATION.CONTRACT_DESERIALIZATION_FAILED', 'Contract JSON is invalid', {
        why: `Failed to deserialize ${contractPathAbsolute}: ${error instanceof Error ? error.message : String(error)}`,
        nextActions: [runCommandAction('Regenerate the contract', emit)],
        cause: error,
        ...ifDefined('meta', contractValidationMeta(error)),
      }),
    );
  }

  const toStorageHash = toContract.storage?.storageHash;
  if (typeof toStorageHash !== 'string') {
    return notOk(
      errorRuntime('CONTRACT.VALIDATION_FAILED', 'Contract is missing storageHash', {
        why: `Contract at ${contractPathAbsolute} has no storageHash`,
        nextActions: [runCommandAction('Regenerate the contract', emit)],
      }),
    );
  }

  const verifySnapshotContent = snapshotVerifierFor(config);
  const loaded = await loadContractSpaceAggregateForCli({
    targetId: config.target.targetId,
    migrationsDir,
    appContract: toContract,
    extensions: config.extensions ?? [],
    deserializeContract: (json) => familyInstance.deserializeContract(json),
    ...ifDefined('verifySnapshotContent', verifySnapshotContent),
  });
  if (!loaded.ok) {
    return notOk(loaded.failure);
  }
  const aggregate = loaded.value;
  const packageCorruptionFailure = refusePackageCorruptionOnAggregate(aggregate, migrationsDir);
  if (packageCorruptionFailure) {
    return notOk(packageCorruptionFailure);
  }

  const packages = aggregate.app.packages;

  let fromHash: string | null = null;
  const rerun = {
    command: 'migration new',
    name: options.name,
    flags: options.name === undefined ? [] : [`--name=${shellQuoted(options.name)}`],
  } as const;

  if (options.from !== undefined) {
    const from = options.from;
    const namesEmptyOrReserved = isReservedContractRef(from) || from === EMPTY_CONTRACT_HASH;
    if (packages.length === 0 && !namesEmptyOrReserved) {
      const empty = `--from ${EMPTY_CONTRACT_REF}`;
      return notOk(
        errorRuntime('MIGRATION.HASH_NOT_IN_GRAPH', '--from names no migration yet', {
          why: `--from "${from}" must name a contract a migration in ${appMigrationsRelative} records, or ${EMPTY_CONTRACT_REF}, and ${appMigrationsRelative} has no migrations yet.`,
          nextActions:
            aggregate.app.refs['db'] === undefined
              ? [
                  chooseAction(
                    `Omit --from, or pass ${empty}: the first migration starts from an empty database.`,
                  ),
                ]
              : [
                  runCommandAction(
                    'Run this command first, which writes the baseline migration for the db ref',
                    cliCommand(invocation, 'migration plan'),
                  ),
                  chooseAction(
                    `Or pass ${empty}, but only for a database that is empty: one at the db ref's contract cannot apply a migration from an empty database.`,
                  ),
                ],
          meta: { input: from },
        }),
      );
    }
    const origin = resolveExplicitOrigin(from, {
      space: aggregate.app,
      migrationDirResolution: migrationDirResolutionFor(config, cwd),
      invocation,
      notInGraph: (hash, refName) => {
        if (refName === undefined) {
          return errorRuntime('MIGRATION.HASH_NOT_IN_GRAPH', 'Starting contract not found', {
            why: `--from "${from}" names contract ${hash}, which no migration in ${appMigrationsRelative} records.`,
            nextActions: [
              runCommandAction(
                'See the contracts migrations record',
                cliCommand(invocation, 'migration list'),
              ),
              chooseAction('Then pass --from a contract a migration records.'),
            ],
            meta: { input: from, storageHash: hash },
          });
        }
        return errorContractNotInGraph(hash, refName, planSpaceOf(aggregate.app), {
          invocation,
          meta: { input: from },
          rerun,
        });
      },
    });
    if (!origin.ok) {
      return notOk(origin.failure);
    }
    fromHash = origin.value.kind === 'empty' ? null : origin.value.ref.hash;
  } else {
    const origin = resolveDefaultOriginHash(aggregate.app, invocation, rerun);
    if (!origin.ok) {
      return notOk(origin.failure);
    }
    if (origin.value.kind === 'ref-needs-baseline') {
      return notOk(
        errorRuntime('MIGRATION.HASH_NOT_IN_GRAPH', 'The db ref is not a graph node yet', {
          why: `The db ref points at ${origin.value.fromHash}, but ${appMigrationsRelative} contains no migrations, so that contract is not a graph node and nothing can chain from it.`,
          nextActions: [
            runCommandAction(
              'Run this command first; on an empty graph it writes the baseline migration for the db ref, and a delta to the emitted contract when the contract changed',
              cliCommand(invocation, 'migration plan'),
            ),
            runCommandAction(
              'Then see the contracts the new migration can start at',
              cliCommand(invocation, 'migration list'),
            ),
            runCommandAction(
              'Then run this command with the contract the new migration starts at; without `--from`, `migration new` starts from the db ref, where a contract that did not change leaves nothing to scaffold',
              cliCommand(invocation, 'migration new', ['--from', CONTRACT_PLACEHOLDER]),
            ),
          ],
          meta: { ref: { name: origin.value.refName }, storageHash: origin.value.fromHash },
        }),
      );
    }
    fromHash = origin.value.fromHash;
  }

  if (fromHash === toStorageHash && !options.from) {
    return notOk(
      errorRuntime('MIGRATION.NO_CHANGES', 'No changes detected', {
        why: 'The from and to contract hashes are identical — there is nothing to migrate.',
        nextActions: [
          chooseAction('Change the contract'),
          runCommandAction('Then run this command before creating a new migration', emit),
          chooseAction(
            'Or, to author a data-only migration on the current contract hash, pass `--from <contract>` explicitly.',
          ),
        ],
      }),
    );
  }

  const timestamp = new Date();
  const slug = options.name ?? 'migration';
  const dirName = formatMigrationDirName(timestamp, slug);
  const packageDir = join(appMigrationsDir, dirName);

  // `migration new` scaffolds an empty `migration.ts` for the user to
  // fill, so we attest over `ops: []`. Re-running self-emit after the
  // user adds operations will produce a different `migrationHash` (over
  // the real ops). This is intentional — there is no on-disk draft.
  const baseMetadata: Omit<MigrationMetadata, 'migrationHash'> = {
    from: fromHash,
    to: toStorageHash,
    providedInvariants: [],
    createdAt: timestamp.toISOString(),
  };
  const metadata: MigrationMetadata = {
    ...baseMetadata,
    migrationHash: computeMigrationHash(baseMetadata, []),
  };

  const migrations = getTargetMigrations(config.target);
  if (!migrations) {
    return notOk(
      errorTargetMigrationNotSupported({
        why: `Target "${config.target.targetId}" does not support migrations`,
      }),
    );
  }

  try {
    assertFrameworkComponentsCompatible(config.family.familyId, config.target.targetId, [
      config.target,
      config.adapter,
      ...(config.extensions ?? []),
    ]);

    const declarations = await renderSnapshotDeclarations({
      client: options.client,
      contractJson: parsedContract,
      contractJsonPath: contractPathAbsolute,
      typesModule: typesModule.value,
    });
    if (!declarations.ok) {
      return notOk(declarations.failure);
    }

    await writeMigrationPackage(packageDir, metadata, []);
    await writeContractSnapshot(migrationsDir, toStorageHash, {
      contractJson: parsedContract,
      contractDts: declarations.value,
    });

    const planner = migrations.createPlanner(controlAdapter);
    const emptyPlan = planner.emptyMigration(
      {
        packageDir,
        contractJsonPath: join(contractSnapshotDir(migrationsDir, toStorageHash), 'contract.json'),
        fromHash,
        toHash: toStorageHash,
        snapshotsImportPath: snapshotsImportPathFrom(packageDir, migrationsDir),
      },
      APP_SPACE_ID,
    );
    await writeMigrationTs(packageDir, emptyPlan.renderTypeScript(migrationModule.value));

    return ok({
      ok: true as const,
      dir: relative(cwd, packageDir),
      from: fromHash,
      to: toStorageHash,
      summary: `Scaffolded migration at ${relative(cwd, packageDir)}`,
    });
  } catch (error) {
    return notOk(errorFromCaught(error, (message) => `Failed to scaffold migration: ${message}`));
  }
}
