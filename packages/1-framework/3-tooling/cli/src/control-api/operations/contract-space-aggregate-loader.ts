import { readFile } from 'node:fs/promises';
import type { PrismaConfig } from '@internal/config/config-types';
import type { Contract } from '@internal/contract/types';
import type {
  ControlExtensionDescriptor,
  MigrationAccessChange,
  MigrationPlanOperation,
} from '@internal/framework-components/control';
import { createControlStack } from '@internal/framework-components/control';
import type {
  ContractSpaceAggregate,
  DeclaredExtensionEntry,
  IntegrityQueryOptions,
  IntegrityViolation,
} from '@internal/migration-tools/aggregate-loading';
import { loadContractSpaceAggregate } from '@internal/migration-tools/aggregate-loading';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import type { SnapshotContentVerifier } from '@internal/migration-tools/contract-snapshot-store';
import { contractSnapshotDir } from '@internal/migration-tools/contract-snapshot-store';
import { errorInvalidRefFile } from '@internal/migration-tools/errors';
import { isPinnedSpaceFolder } from '@internal/migration-tools/space-directories';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { isInvariantError } from '@internal/utils/invariant-error';
import { notOk, ok, type Result } from '@internal/utils/result';
import type { NextAction } from '@prisma/cli-engine/protocol';
import { join, relative } from 'pathe';
import { CliStructuredError, errorTargetMismatch } from '../../utils/cli-errors';
import { readContractEnvelope, resolveContractPath } from '../../utils/command-helpers';
import { toDeclaredExtensionsFromRaw } from '../../utils/extension-pack-inputs';
import type { ViolationNotAboutAFolder } from '../../utils/integrity-violation-to-check-failure';
import {
  byLeftoverExtensionKind,
  configuredExtensionIdsOf,
  leftoverExtensionClause,
} from '../../utils/leftover-extension';
import {
  chooseAction,
  migrationPackageRepairActions,
  runCommandAction,
} from '../../utils/next-actions';
import { snapshotVerifierFor } from '../../utils/snapshot-content-verification';
import { errorFromCaught, formatVersionFailure } from './caught-errors';

const CONTRACT_SPACES_DOCS_URL = 'https://pris.ly/contract-spaces';

function contractSpaceViolationError(
  summary: string,
  options: {
    readonly why: string;
    readonly nextActions: readonly NextAction[];
    readonly violations: readonly IntegrityViolation[];
  },
): CliStructuredError {
  return new CliStructuredError('MIGRATION.CONTRACT_SPACE_VIOLATION', summary, {
    why: options.why,
    nextActions: options.nextActions,
    docsUrl: CONTRACT_SPACES_DOCS_URL,
    meta: { violations: options.violations },
  });
}

/**
 * Build the `MIGRATION.CONTRACT_SPACE_VIOLATION` structured-error envelope for a contract-space
 * target mismatch. Shared between the declared-extension precheck (the
 * descriptor's configured target disagrees with the project target) and
 * the on-disk-contract check surfaced by `checkIntegrity`.
 */
function targetMismatchError(
  spaceId: string,
  expected: string,
  actual: string,
): CliStructuredError {
  return contractSpaceViolationError(`Contract-space target mismatch for "${spaceId}"`, {
    why: `Space "${spaceId}" targets "${actual}" but the project's adapter targets "${expected}".`,
    nextActions: [
      chooseAction(
        'Update the extension descriptor to target the configured database, or change the project adapter.',
      ),
    ],
    violations: [{ kind: 'targetMismatch', spaceId, expected, actual }],
  });
}

/**
 * Human-readable detail for an integrity violation, used as the `why`
 * of the `integrityFailure` envelope. Mirrors the messages the prior
 * throw-on-load loader produced so downstream consumers see the same
 * text for the same on-disk state.
 */
function describeIntegrityViolation(violation: IntegrityViolation): string {
  switch (violation.kind) {
    case 'hashMismatch':
      return `Migration "${violation.dirName}" stored hash "${violation.stored}" does not match computed hash "${violation.computed}".`;
    case 'providedInvariantsMismatch':
      return `Migration "${violation.dirName}" providedInvariants in migration.json disagrees with ops.json.`;
    case 'packageUnloadable':
      return `Migration "${violation.dirName}" could not be loaded: ${violation.detail}`;
    case 'sameSourceAndTarget':
      return `Migration "${violation.dirName}" has source equal to target (${violation.hash}) with no data invariant — a true no-op self-edge.`;
    case 'headRefMissing':
      return `Head ref \`refs/head.json\` is missing for contract space "${violation.spaceId}".`;
    case 'headRefNotInGraph':
      return `Head ref ${violation.hash} for contract space "${violation.spaceId}" is not present in the migration graph.`;
    case 'refUnreadable':
      return `Ref "${violation.refName}" for contract space "${violation.spaceId}" is unreadable: ${violation.detail}`;
    case 'duplicateMigrationHash':
      return `Multiple migrations in space "${violation.spaceId}" share migrationHash "${violation.migrationHash}" (${violation.dirNames.join(', ')}).`;
    default: {
      const spaceId = 'spaceId' in violation ? violation.spaceId : '*';
      return `Integrity violation "${violation.kind}" for contract space "${spaceId}".`;
    }
  }
}

/**
 * Map the integrity violations `checkIntegrity` reports into a single
 * CLI structured-error envelope, preserving the error codes the prior
 * throw-on-load loader emitted: `MIGRATION.CONTRACT_SPACE_LAYOUT_VIOLATION`
 * (layout drift, bundled) and `MIGRATION.CONTRACT_SPACE_VIOLATION` (target /
 * disjointness / contract-validation / structural integrity). Returns
 * `null` when there is nothing to refuse on.
 *
 * Precedence reproduces the prior loader's first-failure ordering:
 * layout drift first (every offence bundled into one envelope), then
 * target mismatch, then disjointness, then a contract-validation
 * failure, then any remaining structural integrity violation.
 */
function layoutAdvice(
  layout: readonly Extract<
    IntegrityViolation,
    { kind: 'orphanSpaceDir' | 'declaredButUnmigrated' }
  >[],
  migrationsDir: string,
  configuredExtensionIds: ReadonlySet<string>,
): { readonly causes: readonly string[]; readonly nextActions: readonly NextAction[] } {
  const spaceDir = `\`${migrationsDir}/<space>/\``;
  const orphans = layout.filter((v) => v.kind === 'orphanSpaceDir');
  const pinned = orphans.filter((v) => isPinnedSpaceFolder(migrationsDir, v.spaceId));
  const other = orphans.filter((v) => !isPinnedSpaceFolder(migrationsDir, v.spaceId));
  const folders = (spaces: readonly { readonly spaceId: string }[]) =>
    spaces.map(({ spaceId }) => `\`${migrationsDir}/${spaceId}/\``).join(', ');
  const leftover = byLeftoverExtensionKind(
    pinned,
    ({ spaceId }) => spaceId,
    configuredExtensionIds,
  ).map(({ kind, items }) => {
    const one = items.length === 1;
    const names = items.map(({ spaceId }) => `"${spaceId}"`).join(', ');
    return kind === 'removed'
      ? {
          cause: `${folders(items)} ${one ? 'belongs to an extension that is' : 'belong to extensions that are'} no longer in \`extensions\` (${names}).`,
          nextActions: [
            runCommandAction(
              `Run this command in your project, which deletes ${folders(items)}, and commit the deletion`,
              '{bin} contract emit',
            ),
            chooseAction(`Or add the extension back (${names}).`),
          ],
        }
      : {
          cause: `${folders(items)} ${one ? 'was' : 'were'} written by \`{bin} contract emit\` for ${one ? 'extension' : 'extensions'} ${names}, ${leftoverExtensionClause(kind, one)}.`,
          nextActions: [
            runCommandAction(
              `Run this command in your project to delete ${folders(items)}, and commit the deletion`,
              '{bin} contract emit',
            ),
          ],
        };
  });
  return {
    causes: [
      ...leftover.map(({ cause }) => cause),
      ...(other.length > 0
        ? [
            `${folders(other)} ${other.length === 1 ? 'is' : 'are'} not one of Prisma's folders: Prisma treats every folder under \`${migrationsDir}/\` as belonging to an extension.`,
          ]
        : []),
    ],
    nextActions: [
      ...(layout.some((v) => v.kind === 'declaredButUnmigrated')
        ? [
            runCommandAction(
              `Write the pinned files of each declared extension pack under ${spaceDir}`,
              '{bin} contract emit',
            ),
          ]
        : []),
      ...leftover.flatMap(({ nextActions }) => nextActions),
      ...(other.length > 0
        ? [chooseAction(`Move ${folders(other)} out of \`${migrationsDir}/\`.`)]
        : []),
    ],
  };
}

export function mapIntegrityViolations(
  violations: readonly ViolationNotAboutAFolder[],
  migrationsDir: string,
): CliStructuredError | null;
export function mapIntegrityViolations(
  violations: readonly IntegrityViolation[],
  migrationsDir: string,
  configuredExtensionIds: ReadonlySet<string>,
): CliStructuredError | null;
export function mapIntegrityViolations(
  violations: readonly IntegrityViolation[],
  migrationsDir: string,
  configuredExtensionIds: ReadonlySet<string> = new Set(),
): CliStructuredError | null {
  if (violations.length === 0) return null;

  const layout = violations.filter(
    (v): v is Extract<IntegrityViolation, { kind: 'orphanSpaceDir' | 'declaredButUnmigrated' }> =>
      v.kind === 'orphanSpaceDir' || v.kind === 'declaredButUnmigrated',
  );
  if (layout.length > 0) {
    const lines = layout.map((v) => `- [${v.kind}] ${v.spaceId}`);
    const summary =
      layout.length === 1
        ? 'Contract-space layout violation detected'
        : `Contract-space layout violations detected (${layout.length})`;
    const { causes, nextActions } = layoutAdvice(layout, migrationsDir, configuredExtensionIds);
    return new CliStructuredError('MIGRATION.CONTRACT_SPACE_LAYOUT_VIOLATION', summary, {
      why: `The on-disk \`${migrationsDir}/\` directory and your \`extensions\` declaration are not in agreement.\n${[...lines, ...causes].join('\n')}`,
      nextActions,
      docsUrl: CONTRACT_SPACES_DOCS_URL,
      meta: { violations: layout },
    });
  }

  const targetMismatch = violations.find((v) => v.kind === 'targetMismatch');
  if (targetMismatch && targetMismatch.kind === 'targetMismatch') {
    return targetMismatchError(
      targetMismatch.spaceId,
      targetMismatch.expected,
      targetMismatch.actual,
    );
  }

  const disjointness = violations.find((v) => v.kind === 'disjointness');
  if (disjointness && disjointness.kind === 'disjointness') {
    return contractSpaceViolationError(
      `Contract-space disjointness violation: storage element "${disjointness.element}" claimed by multiple spaces`,
      {
        why: `Spaces ${disjointness.claimedBy.map((s) => `"${s}"`).join(', ')} all claim the storage element "${disjointness.element}". Each storage element must be owned by exactly one contract space.`,
        nextActions: [
          chooseAction(
            'Update the conflicting contracts so each storage element is claimed by exactly one space.',
          ),
        ],
        violations: [disjointness],
      },
    );
  }

  const contractUnreadable = violations.find((v) => v.kind === 'contractUnreadable');
  if (contractUnreadable && contractUnreadable.kind === 'contractUnreadable') {
    return contractSpaceViolationError(
      `Contract-space contract validation failed for "${contractUnreadable.spaceId}"`,
      {
        why: contractUnreadable.detail,
        nextActions: extensionHeadSnapshotActions(migrationsDir, contractUnreadable.hash),
        violations: [contractUnreadable],
      },
    );
  }

  const refUnreadable = violations.find((v) => v.kind === 'refUnreadable');
  if (refUnreadable && refUnreadable.kind === 'refUnreadable') {
    return errorInvalidRefFile(
      refUnreadable.path,
      refUnreadable.detail,
      refUnreadable.policyIssues,
    );
  }

  // Any remaining recoverable structural violation refuses as an
  // integrity failure, surfacing the first one's detail (every violation
  // is still computed; the gate just renders one envelope).
  const structural = violations[0]!;
  const spaceId = 'spaceId' in structural ? structural.spaceId : '*';
  return contractSpaceViolationError(`Contract-space integrity failure for "${spaceId}"`, {
    why: describeIntegrityViolation(structural),
    nextActions:
      structural.kind === 'hashMismatch' ||
      structural.kind === 'providedInvariantsMismatch' ||
      structural.kind === 'packageUnloadable'
        ? migrationPackageRepairActions({
            spaceId: structural.spaceId,
            packageDir: join(migrationsDir, structural.spaceId, structural.dirName),
            cwd: process.cwd(),
          })
        : [
            chooseAction(
              `Restore the on-disk \`${migrationsDir}\` directory from version control.`,
            ),
          ],
    violations: [structural],
  });
}

function extensionHeadSnapshotActions(
  migrationsDir: string,
  hash: string | undefined,
): readonly NextAction[] {
  return hash === undefined
    ? [
        runCommandAction(
          'Run this command, which emits contract.json from the contract source and writes the head ref and the head snapshot of each extension from the installed extension',
          '{bin} contract emit',
        ),
      ]
    : [
        chooseAction('If the file was edited by hand, restore it from version control.'),
        runCommandAction(
          `Or delete ${relative(process.cwd(), contractSnapshotDir(migrationsDir, hash))} and run this command, which emits contract.json from the contract source and writes the snapshot again from the installed extension`,
          '{bin} contract emit',
        ),
      ];
}

/** A stored file of the migrations directory the aggregate could not read: a ref, or a migration's `migration.json`. */
export type UnreadableFile = Extract<
  IntegrityViolation,
  { readonly kind: 'refUnreadable' | 'packageUnloadable' }
>;

/** Every ref and migration the aggregate left out because it could not read the file. */
export function unreadableFiles(aggregate: ContractSpaceAggregate): readonly UnreadableFile[] {
  return aggregate
    .checkIntegrity()
    .filter(
      (violation): violation is UnreadableFile =>
        violation.kind === 'refUnreadable' || violation.kind === 'packageUnloadable',
    );
}

/** The unreadable ref of `spaceId` that `name` names, when there is one: a command that resolves the name refuses with it, never calling the ref unknown. */
export function unreadableRefNamed(
  aggregate: ContractSpaceAggregate,
  spaceId: string,
  name: string,
): UnreadableFile | undefined {
  return unreadableFiles(aggregate).find(
    (file) => file.kind === 'refUnreadable' && file.spaceId === spaceId && file.refName === name,
  );
}

/**
 * Inputs needed to compose the aggregate loader at the CLI surface.
 *
 * Keeps the loader framework-neutral (no `Config` import) by accepting
 * already-resolved structural inputs: validated app contract, target
 * id, migrations root directory, and the set of extension descriptors.
 */
export interface BuildAggregateInputs<TFamilyId extends string, TTargetId extends string> {
  readonly targetId: TTargetId;
  readonly migrationsDir: string;
  readonly appContract: Contract;
  readonly extensions: ReadonlyArray<ControlExtensionDescriptor<TFamilyId, TTargetId>>;
  readonly deserializeContract: (contractJson: unknown) => Contract;
  /** Content check for contract snapshots resolved through the aggregate; build it with `snapshotVerifierFor(config)` so the recompute uses the family's `normalizeStorage`. */
  readonly verifySnapshotContent?: SnapshotContentVerifier;
  /**
   * What the load does with a ref or migration whose file it could not read: refuse (the default), or keep the aggregate without the file, for a command that only lists and reports each one with {@link unreadableFiles}. A command that acts on the migrations refuses, so a file it could not read is never silently left out.
   */
  readonly whenFileUnreadable?: 'refuse' | 'report';
}

function declaredExtensionsFromInputs(
  extensions: BuildAggregateInputs<string, string>['extensions'],
): readonly DeclaredExtensionEntry[] {
  return toDeclaredExtensionsFromRaw(extensions as ReadonlyArray<unknown>);
}

/**
 * Reject extension descriptors whose configured target disagrees with
 * the project target before any on-disk read.
 */
export function refuseDeclaredExtensionTargetMismatch<
  TFamilyId extends string,
  TTargetId extends string,
>(inputs: BuildAggregateInputs<TFamilyId, TTargetId>): CliStructuredError | null {
  for (const declared of declaredExtensionsFromInputs(inputs.extensions)) {
    if (declared.targetId !== inputs.targetId) {
      return targetMismatchError(declared.id, inputs.targetId, declared.targetId);
    }
  }
  return null;
}

/**
 * Refuse an application contract emitted for another target than the config's, for example a `contract.json` left from before the project moved from MySQL to MariaDB. No hash covers the target, so its storage hash can still match the database's signature; this check is what stops a command from signing or migrating the database with it.
 */
export function refuseAppContractTargetMismatch<TFamilyId extends string, TTargetId extends string>(
  inputs: BuildAggregateInputs<TFamilyId, TTargetId>,
): CliStructuredError | null {
  const actual = inputs.appContract.target;
  if (actual === inputs.targetId) return null;
  return errorTargetMismatch(inputs.targetId, actual, {
    why: `The contract was emitted for target "${actual}", but the config's target is "${inputs.targetId}". Run \`{bin} contract emit\` to write the contract for the configured target.`,
  });
}

/**
 * Load the tolerant {@link ContractSpaceAggregate} once at the CLI
 * surface. Construction never throws on disk content; callers query
 * {@link ContractSpaceAggregate.app} / extension facets instead of
 * re-reading `migrations/`.
 */
export async function loadContractSpaceAggregateForCli<
  TFamilyId extends string,
  TTargetId extends string,
>(
  inputs: BuildAggregateInputs<TFamilyId, TTargetId>,
): Promise<Result<ContractSpaceAggregate, CliStructuredError>> {
  const targetFailure =
    refuseAppContractTargetMismatch(inputs) ?? refuseDeclaredExtensionTargetMismatch(inputs);
  if (targetFailure) {
    return notOk(targetFailure);
  }

  const aggregate = await loadContractSpaceAggregate({
    migrationsDir: inputs.migrationsDir,
    deserializeContract: inputs.deserializeContract,
    appContract: inputs.appContract,
    ...ifDefined('verifySnapshotContent', inputs.verifySnapshotContent),
  });
  if (inputs.whenFileUnreadable !== 'report') {
    const refusal = mapIntegrityViolations(unreadableFiles(aggregate), inputs.migrationsDir);
    if (refusal !== null) return notOk(refusal);
  }
  return ok(aggregate);
}

/**
 * Run `checkIntegrity` on a loaded aggregate and map violations into
 * the contract-space refusal envelope, or return `null` when the model
 * is acceptable for the requested check scope.
 */
export function refuseContractSpaceIntegrity(
  aggregate: ContractSpaceAggregate,
  options: IntegrityQueryOptions,
  migrationsDir: string,
  configuredExtensionIds: ReadonlySet<string>,
): CliStructuredError | null {
  return mapIntegrityViolations(
    aggregate.checkIntegrity(options),
    migrationsDir,
    configuredExtensionIds,
  );
}

const PACKAGE_CORRUPTION_KINDS = new Set<IntegrityViolation['kind']>([
  'hashMismatch',
  'providedInvariantsMismatch',
  'packageUnloadable',
]);

/** Refuses a migration package whose files are corrupt (`hashMismatch`, `providedInvariantsMismatch`, `packageUnloadable`), for a command such as `migration new` that reads the graph but not the contracts of extension spaces. */
export function refusePackageCorruptionOnAggregate(
  aggregate: ContractSpaceAggregate,
  migrationsDir: string,
): CliStructuredError | null {
  const corruption = aggregate
    .checkIntegrity()
    .filter((v): v is ViolationNotAboutAFolder => PACKAGE_CORRUPTION_KINDS.has(v.kind));
  return mapIntegrityViolations(corruption, migrationsDir);
}

/**
 * Construct the tolerant {@link ContractSpaceAggregate} at the CLI
 * surface and apply the explicit integrity refusal.
 *
 * App-space migration packages are read from `migrations/<app>/` by the
 * loader itself; callers no longer thread them through.
 */
export async function buildContractSpaceAggregate<
  TFamilyId extends string,
  TTargetId extends string,
>(
  inputs: BuildAggregateInputs<TFamilyId, TTargetId>,
): Promise<Result<ContractSpaceAggregate, CliStructuredError>> {
  const declaredExtensions = declaredExtensionsFromInputs(inputs.extensions);
  const loaded = await loadContractSpaceAggregateForCli(inputs);
  if (!loaded.ok) {
    return loaded;
  }
  const failure = refuseContractSpaceIntegrity(
    loaded.value,
    {
      declaredExtensions,
      checkContracts: true,
    },
    inputs.migrationsDir,
    configuredExtensionIdsOf(inputs.extensions),
  );
  if (failure) {
    return notOk(failure);
  }
  return ok(loaded.value);
}

/**
 * Build a minimal app {@link Contract} carrying only the project's
 * contract-identity (`storage.storageHash` + `target` / `targetFamily`)
 * when the real `contract.json` is absent or undeserializable.
 *
 * `loadContractSpaceAggregate` requires an `appContract` to synthesise the
 * app space's head ref from its storage hash. Read commands query only that
 * hash and the target — never `models` — so an empty-`models` stand-in is
 * sufficient for them. It is *not* a valid contract for any consumer that
 * reads schema, which is why this is confined to the read-aggregate path.
 */
export function appContractStandInFromIdentity(args: {
  readonly contractHash: string;
  readonly targetId: string;
  readonly targetFamily: string;
}): Contract {
  return blindCast<
    Contract,
    'read-aggregate consumers query only storage.storageHash and target; empty models stand in for an unreadable contract.json'
  >({
    storage: { storageHash: args.contractHash },
    target: args.targetId,
    targetFamily: args.targetFamily,
    models: {},
    profileHash: EMPTY_CONTRACT_HASH,
  });
}

export async function loadContractRawSafely(config: {
  contract?: { output?: string };
}): Promise<unknown | null> {
  try {
    const path = resolveContractPath(config);
    const raw = await readFile(path, 'utf-8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * Tolerant {@link ContractSpaceAggregate} assembly for read-only CLI
 * commands. No integrity gate — callers query `aggregate.app` (or other
 * facets) without re-reading `migrations/`. When `contract.json` is absent
 * or undeserializable, the app contract falls back to an identity-only
 * stand-in ({@link appContractStandInFromIdentity}), so these commands
 * load without requiring a readable contract.
 */
export async function buildReadAggregate(
  config: PrismaConfig,
  options: {
    readonly migrationsDir: string;
    /** Command-scoped verifier to share the verified-hash memo; defaults to one built from `config`. */
    readonly verifySnapshotContent?: SnapshotContentVerifier;
    readonly whenFileUnreadable?: 'refuse' | 'report';
  },
): Promise<
  Result<
    {
      readonly aggregate: ContractSpaceAggregate;
      readonly contractHash: string;
      readonly storageNameOf: (operation: MigrationPlanOperation) => string;
      readonly accessChangesOf: (
        operations: readonly MigrationPlanOperation[],
      ) => readonly MigrationAccessChange[];
      /** Where the family keeps its signatures, which an unreadable signature's error names. */
      readonly signatureLocation: string;
      /** Where the database records its config, which unreadable policies' error names. */
      readonly databaseConfigLocation: string;
      /** The family's contract reader, for a command that reads a stored contract it holds. */
      readonly deserializeContract: (contractJson: unknown) => Contract;
      /** Why the family refused `contract.json`, when it did; the aggregate then holds a stand-in with only its hash. */
      readonly contractRefusal: string | undefined;
    },
    CliStructuredError
  >
> {
  let contractHash: string = EMPTY_CONTRACT_HASH;
  let envelopeRefusal: string | undefined;
  try {
    const envelope = await readContractEnvelope(config);
    contractHash = envelope.storageHash;
  } catch (error) {
    const formatFailure = formatVersionFailure(error);
    if (formatFailure !== undefined) return notOk(formatFailure);
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
      envelopeRefusal =
        error instanceof SyntaxError
          ? `${resolveContractPath(config)} is not valid JSON: ${error.message}`
          : error instanceof Error
            ? error.message
            : String(error);
    }
  }

  try {
    const contractRawForAggregate = await loadContractRawSafely(config);
    const stack = createControlStack(config);
    const familyInstance = config.family.create(stack);
    const deserializeContract = (json: unknown): Contract =>
      familyInstance.deserializeContract(json);
    let appContractForLoad: Contract = appContractStandInFromIdentity({
      contractHash,
      targetId: config.target.targetId,
      targetFamily: config.target.familyId,
    });
    let contractRefusal = envelopeRefusal;
    if (contractRawForAggregate !== null) {
      try {
        appContractForLoad = deserializeContract(contractRawForAggregate);
      } catch (error) {
        const formatFailure = formatVersionFailure(error, resolveContractPath(config));
        if (formatFailure !== undefined) return notOk(formatFailure);
        if (isInvariantError(error)) throw error;
        contractRefusal = `${resolveContractPath(config)}: ${error instanceof Error ? error.message : String(error)}`;
      }
    }

    const loaded = await loadContractSpaceAggregateForCli({
      targetId: config.target.targetId,
      migrationsDir: options.migrationsDir,
      appContract: appContractForLoad,
      extensions: config.extensions ?? [],
      deserializeContract,
      ...ifDefined(
        'verifySnapshotContent',
        options.verifySnapshotContent ?? snapshotVerifierFor(config),
      ),
      ...ifDefined('whenFileUnreadable', options.whenFileUnreadable),
    });
    if (!loaded.ok) {
      return loaded;
    }
    return ok({
      aggregate: loaded.value,
      contractHash,
      storageNameOf: (operation: MigrationPlanOperation) => familyInstance.storageNameOf(operation),
      accessChangesOf: (operations: readonly MigrationPlanOperation[]) =>
        familyInstance.accessChangesOf(operations),
      signatureLocation: familyInstance.signatureLocation,
      databaseConfigLocation: familyInstance.databaseConfigLocation,
      deserializeContract,
      contractRefusal,
    });
  } catch (error) {
    return notOk(
      errorFromCaught(error, (message) => `Failed to read migrations directory: ${message}`),
    );
  }
}
