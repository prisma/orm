import { readdir, rename, rm } from 'node:fs/promises';
import { APP_SPACE_ID } from '@internal/framework-components/control';
import { writeContractSnapshot } from '@internal/migration-tools/contract-snapshot-store';
import { MigrationToolsError } from '@internal/migration-tools/errors';
import { materialiseExtensionMigrationPackageIfMissing } from '@internal/migration-tools/io';
import {
  isPinnedSpaceFolder,
  isValidSpaceId,
  listContractSpaceDirectories,
  readContractSpaceHeadRef,
} from '@internal/migration-tools/space-directories';
import { planAllSpaces, type SpacePlanOutput } from '@internal/migration-tools/space-planning';
import {
  emitContractSpaceArtifacts,
  spaceMigrationDirectory,
} from '@internal/migration-tools/spaces';
import type { NonExhaustive } from '@internal/utils/types';
import { join } from 'pathe';
import type { DescriptorMigrationPackage } from '../../utils/extension-pack-inputs';

/**
 * Minimal descriptor view consumed by the seed phase. Mirrors the shape
 * the SQL family ships on each declared extension entry; only the fields
 * the seed phase needs are surfaced.
 */
export interface SeedPhaseExtensionInput {
  readonly id: string;
  readonly contractSpace?: {
    readonly contractJson: unknown;
    readonly headRef: { readonly hash: string; readonly invariants: readonly string[] };
    readonly migrations: readonly DescriptorMigrationPackage[];
  };
}

export interface ContractSpaceSeedPhaseInputs {
  readonly migrationsDir: string;
  readonly extensions: ReadonlyArray<SeedPhaseExtensionInput>;
  readonly signal?: AbortSignal;
}

/**
 * One per-space record describing what the seed phase did for an
 * extension contract space. Surfaced verbatim by the caller (typically
 * `migration plan`) so users see a single line per touched extension.
 *
 * - `action: 'updated'` — the seed phase wrote a file for the space: the
 *   head ref, because the head moved or the file was missing or
 *   unreadable; the head snapshot, because it was absent or its
 *   `contract.json` differed from the descriptor's (another target or
 *   capability list under the same storage hash); the snapshot of a
 *   contract another of its migrations ends at, because it was absent; or
 *   a descriptor-shipped migration package new under
 *   `migrations/<spaceId>/<dirName>/`. `writtenPaths` names each one.
 * - `action: 'unchanged'` — every one of those files already held what
 *   the descriptor gives, and nothing was written.
 */
export interface ContractSpaceSeedPhaseRecord {
  readonly spaceId: string;
  readonly action: NonExhaustive<'updated' | 'unchanged'>;
  readonly priorHash: string | null;
  readonly newHash: string;
  readonly newMigrationDirs: readonly string[];
  /** Absolute path of each file or directory this run wrote for the space: the head snapshot, `refs/head.json`, each other snapshot a migration ends at, and each new migration directory. */
  readonly writtenPaths: readonly string[];
}

/** A pinned folder of a space the project no longer has. */
export interface RemovedSpaceFolder {
  readonly spaceId: string;
  /** Absolute path of the folder. */
  readonly path: string;
}

export interface ContractSpaceSeedPhaseResult {
  readonly seeded: readonly ContractSpaceSeedPhaseRecord[];
  /** The pinned folders of spaces no configured extension has any more, which the phase removed. */
  readonly removed: readonly RemovedSpaceFolder[];
  /** Such folders it could not remove, each with the reason: a folder it could not rename out of the loader's view, at its own path, or what it renamed and could not finish deleting, at its hidden path. Running it again removes them. */
  readonly notRemoved: readonly (RemovedSpaceFolder & { readonly reason: string })[];
}

/**
 * Phase-1 of the two-phase `migration plan` pipeline (sub-spec § 4), and the
 * step of `contract emit` that writes each pack's pinned files.
 *
 * For every extension that exposes a `contractSpace`:
 *
 * 1. Read the on-disk head ref (returns `null` on first emit).
 * 2. Write the head contract into the migrations-root snapshot store
 *    (keyed by storage hash, and replaced when the snapshot there differs
 *    from the descriptor's contract) and re-emit `refs/head.json`, via
 *    {@link emitContractSpaceArtifacts}. The framework owns both files;
 *    the storage hash names only `storage`, so a snapshot under it can
 *    still hold another target or capability list.
 * 3. Materialise any descriptor-shipped migration packages not yet on
 *    disk via {@link materialiseExtensionMigrationPackageIfMissing}.
 *    Existing packages are left untouched (by-existence skip).
 * 4. Write the snapshot of each other contract a descriptor-shipped
 *    migration ends at, where the store has none, so the runner can store
 *    every migration's contract in the database.
 *
 * The return value lets the caller render a per-space status line and
 * lets the phase-2 aggregate loader run on a now-consistent disk state
 * (every loaded extension is guaranteed to have its head ref pinned
 * to the descriptor's hash and to ship every package the descriptor
 * declares).
 *
 * Output ordering is deterministic and alphabetical by spaceId (via
 * {@link planAllSpaces}, which also detects duplicate spaceIds). This
 * matches the canonical sort order used by every other aggregate
 * surface (`migrate`, `migration status`, the runner).
 */
export async function runContractSpaceSeedPhase(
  inputs: ContractSpaceSeedPhaseInputs,
): Promise<ContractSpaceSeedPhaseResult> {
  const planInputs = inputs.extensions
    .filter(
      (
        pack,
      ): pack is SeedPhaseExtensionInput & {
        contractSpace: NonNullable<SeedPhaseExtensionInput['contractSpace']>;
      } => pack.contractSpace !== undefined,
    )
    .map((pack) => ({
      spaceId: pack.id,
      priorContract: null,
      newContract: pack.contractSpace.contractJson,
      __pack: pack.contractSpace,
    }));

  // `planAllSpaces` brings deterministic alphabetical ordering and
  // duplicate-spaceId detection. The "planner" callback is a no-op
  // pass-through that simply returns the descriptor's pre-built
  // migration packages.
  const planned: readonly SpacePlanOutput<DescriptorMigrationPackage>[] = planAllSpaces(
    planInputs,
    (input) =>
      (
        input as typeof input & {
          readonly __pack: NonNullable<SeedPhaseExtensionInput['contractSpace']>;
        }
      ).__pack.migrations,
  );

  // Reassemble a spaceId → descriptor lookup so the loop below can read
  // the contractJson / headRef without leaking the typed-cast back into
  // `planAllSpaces`'s output shape.
  const descriptorBySpace = new Map<
    string,
    NonNullable<SeedPhaseExtensionInput['contractSpace']>
  >();
  for (const pack of inputs.extensions) {
    if (pack.contractSpace !== undefined) descriptorBySpace.set(pack.id, pack.contractSpace);
  }

  const seeded: ContractSpaceSeedPhaseRecord[] = [];
  for (const space of planned) {
    const descriptor = descriptorBySpace.get(space.spaceId);
    if (descriptor === undefined) continue;

    inputs.signal?.throwIfAborted();
    const priorHash = await priorHeadHash(inputs.migrationsDir, space.spaceId);

    const artifacts = await emitContractSpaceArtifacts(inputs.migrationsDir, space.spaceId, {
      contract: descriptor.contractJson,
      contractDts: buildPlaceholderContractDts(space.spaceId),
      headRef: { hash: descriptor.headRef.hash, invariants: descriptor.headRef.invariants },
    });

    const spaceDir = spaceMigrationDirectory(inputs.migrationsDir, space.spaceId);
    const newMigrationDirs: string[] = [];
    for (const pkg of space.migrationPackages) {
      inputs.signal?.throwIfAborted();
      const { written } = await materialiseExtensionMigrationPackageIfMissing(spaceDir, pkg);
      if (written) newMigrationDirs.push(pkg.dirName);
    }

    const endSnapshotPaths: string[] = [];
    for (const pkg of space.migrationPackages) {
      if (pkg.endContractJson === undefined || pkg.metadata.to === descriptor.headRef.hash)
        continue;
      inputs.signal?.throwIfAborted();
      const snapshot = await writeContractSnapshot(inputs.migrationsDir, pkg.metadata.to, {
        contractJson: pkg.endContractJson,
        contractDts: buildPlaceholderContractDts(space.spaceId),
      });
      if (snapshot.written) endSnapshotPaths.push(snapshot.dir);
    }

    const writtenPaths = [
      ...artifacts.writtenPaths,
      ...endSnapshotPaths,
      ...newMigrationDirs.map((dirName) => join(spaceDir, dirName)),
    ];
    const action: ContractSpaceSeedPhaseRecord['action'] =
      writtenPaths.length > 0 ? 'updated' : 'unchanged';

    seeded.push({
      spaceId: space.spaceId,
      action,
      priorHash,
      newHash: descriptor.headRef.hash,
      newMigrationDirs,
      writtenPaths,
    });
  }

  const { removed, notRemoved } = await removeStalePinnedFolders(
    inputs.migrationsDir,
    new Set(descriptorBySpace.keys()),
    inputs.signal,
  );
  return { seeded, removed, notRemoved };
}

/** The prefix of the hidden name a pinned folder is moved to before it is deleted; the aggregate loader skips names that start with a dot. */
const REMOVING_PREFIX = '.removing-';

/**
 * Removes each folder under `migrations/` that the aggregate loader would load as an extension space, that holds `refs/head.json` ({@link isPinnedSpaceFolder}), and whose space is not a configured extension with a contract space: the framework wrote it, and nothing writes it again. A folder without `refs/head.json`, such as a user's `migrations/seeds/`, is never removed.
 *
 * Each folder is first renamed to a hidden name, which takes it out of the loader's view in one step, then deleted. A deletion that fails part way leaves only the hidden folder, which the next run deletes; it is reported. A folder that cannot be renamed is reported and left as it was, and the others are still removed.
 */
async function removeStalePinnedFolders(
  migrationsDir: string,
  configuredSpaces: ReadonlySet<string>,
  signal: AbortSignal | undefined,
): Promise<Pick<ContractSpaceSeedPhaseResult, 'removed' | 'notRemoved'>> {
  const removed: RemovedSpaceFolder[] = [];
  const notRemoved: (RemovedSpaceFolder & { reason: string })[] = [];
  const deleteHidden = async (spaceId: string, hidden: string): Promise<void> => {
    try {
      await rm(hidden, { recursive: true, force: true });
    } catch (error) {
      notRemoved.push({ spaceId, path: hidden, reason: reasonOf(error) });
    }
  };

  for (const hidden of await hiddenRemovals(migrationsDir)) {
    signal?.throwIfAborted();
    await deleteHidden(hidden.spaceId, hidden.path);
  }

  const stale = (await listContractSpaceDirectories(migrationsDir)).filter(
    (spaceId) =>
      spaceId !== APP_SPACE_ID &&
      isValidSpaceId(spaceId) &&
      !configuredSpaces.has(spaceId) &&
      isPinnedSpaceFolder(migrationsDir, spaceId),
  );
  for (const spaceId of stale) {
    signal?.throwIfAborted();
    const path = spaceMigrationDirectory(migrationsDir, spaceId);
    const hidden = join(migrationsDir, `${REMOVING_PREFIX}${spaceId}-${Date.now()}`);
    try {
      await rename(path, hidden);
    } catch (error) {
      notRemoved.push({ spaceId, path, reason: reasonOf(error) });
      continue;
    }
    removed.push({ spaceId, path });
    await deleteHidden(spaceId, hidden);
  }
  return { removed, notRemoved };
}

/** The hidden folders an earlier run renamed a pinned folder to and could not finish deleting. */
async function hiddenRemovals(
  migrationsDir: string,
): Promise<readonly { readonly spaceId: string; readonly path: string }[]> {
  let names: readonly string[];
  try {
    names = await readdir(migrationsDir);
  } catch (error) {
    if (error instanceof Error && Reflect.get(error, 'code') === 'ENOENT') return [];
    throw error;
  }
  return names
    .filter((name) => name.startsWith(REMOVING_PREFIX))
    .map((name) => ({
      spaceId: name.slice(REMOVING_PREFIX.length).replace(/-\d+$/, ''),
      path: join(migrationsDir, name),
    }));
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The head the space's `refs/head.json` holds before the seed phase writes it; null when it is absent or its content cannot be read, since the seed phase writes it again from the installed extension. A format version this release does not read is still refused. */
async function priorHeadHash(migrationsDir: string, spaceId: string): Promise<string | null> {
  try {
    return (await readContractSpaceHeadRef(migrationsDir, spaceId))?.hash ?? null;
  } catch (error) {
    if (
      MigrationToolsError.is(error) &&
      (error.code === 'MIGRATION.INVALID_JSON' || error.code === 'MIGRATION.INVALID_REF_FILE')
    ) {
      return null;
    }
    throw error;
  }
}

/**
 * Placeholder `.d.ts` content for an extension space's on-disk mirror.
 *
 * Rendering a fully-typed `.d.ts` for an extension contract requires
 * the SQL-family renderer with the codec / typemap registry threaded
 * through; until that integration ships, the on-disk `.d.ts` is a
 * stub `export {};` module that documents how consumers should
 * validate the sibling `contract.json`. The stub typechecks on its
 * own and does not need any TypeScript suppressions.
 */
function buildPlaceholderContractDts(spaceId: string): string {
  return [
    '/**',
    ` * Placeholder \`.d.ts\` for extension space "${spaceId}".`,
    ' *',
    ' * The framework re-emits this file on every `migration plan` run',
    ' * alongside `contract.json` and `refs/head.json`. A typed `.d.ts`',
    ' * rendering pass for extension contracts is tracked separately;',
    ' * until that ships, consumers should import `contract.json`',
    ' * and pass it through the target descriptor’s `contractSerializer`.',
    ' */',
    'export {};',
    '',
  ].join('\n');
}
