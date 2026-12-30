import type { IntegrityViolation } from '@internal/migration-tools/aggregate-loading';
import { contractSnapshotDir } from '@internal/migration-tools/contract-snapshot-store';
import { isPinnedSpaceFolder } from '@internal/migration-tools/space-directories';
import { InvariantError } from '@internal/utils/invariant-error';
import type { FutureCase } from '@internal/utils/types';
import { join, relative } from 'pathe';
import type { CheckFailure } from '../commands/json/schemas';
import { leftoverExtensionClause, leftoverExtensionKind } from './leftover-extension';
import {
  chooseAction,
  migrationPackageRepairActions,
  runCommandAction,
  snapshotRepairActions,
} from './next-actions';
import type { CliInvocation } from './printed-command';

export type { CheckFailure } from '../commands/json/schemas';

/** A violation whose text does not depend on whether an extension is still in `extensions`. */
export type ViolationNotAboutAFolder = Exclude<
  IntegrityViolation,
  { readonly kind: 'orphanSpaceDir' }
>;

/**
 * Map one {@link IntegrityViolation} onto a `migration check` failure row.
 * Sole catalogue mapping from integrity violations to `MIGRATION.CHECK_*` codes.
 */
export function integrityViolationToCheckFailure(
  violation: ViolationNotAboutAFolder,
  migrationsDir: string,
  invocation: CliInvocation,
): CheckFailure;
export function integrityViolationToCheckFailure(
  violation: IntegrityViolation,
  migrationsDir: string,
  invocation: CliInvocation,
  configuredExtensionIds: ReadonlySet<string>,
): CheckFailure;
export function integrityViolationToCheckFailure(
  violation: IntegrityViolation,
  migrationsDir: string,
  invocation: CliInvocation,
  configuredExtensionIds: ReadonlySet<string> = new Set(),
): CheckFailure {
  const { cwd } = invocation;
  const migrationPathRelative = (dirPath: string): string => relative(cwd, dirPath);
  const migrationFileRelative = (dirPath: string, fileName: string): string =>
    join(migrationPathRelative(dirPath), fileName);
  const repairActions = (spaceId: string, dirName: string) =>
    migrationPackageRepairActions({
      spaceId,
      packageDir: join(migrationsDir, spaceId, dirName),
      cwd,
    });
  const spaceRelative = (spaceId: string): string =>
    migrationPathRelative(join(migrationsDir, spaceId));
  const packageRelative = (spaceId: string, dirName: string): string =>
    migrationPathRelative(join(migrationsDir, spaceId, dirName));
  const refRelative = (spaceId: string, refName: string): string =>
    migrationPathRelative(join(migrationsDir, spaceId, 'refs', `${refName}.json`));

  switch (violation.kind) {
    case 'hashMismatch':
      return {
        space: violation.spaceId,
        code: 'MIGRATION.CHECK_HASH_MISMATCH',
        where: migrationFileRelative(
          join(migrationsDir, violation.spaceId, violation.dirName),
          'migration.json',
        ),
        why: `Stored hash ${violation.stored} does not match recomputed hash ${violation.computed}`,
        nextActions: repairActions(violation.spaceId, violation.dirName),
      };
    case 'providedInvariantsMismatch':
      return {
        space: violation.spaceId,
        code: 'MIGRATION.CHECK_PROVIDED_INVARIANTS_MISMATCH',
        where: packageRelative(violation.spaceId, violation.dirName),
        why: `Migration "${violation.dirName}" providedInvariants in migration.json disagrees with ops.json.`,
        nextActions: repairActions(violation.spaceId, violation.dirName),
      };
    case 'packageUnloadable':
      return {
        space: violation.spaceId,
        code: 'MIGRATION.CHECK_PACKAGE_UNLOADABLE',
        where: packageRelative(violation.spaceId, violation.dirName),
        why: `Migration "${violation.dirName}" could not be loaded: ${violation.detail}. Until it is read, the checks that follow the migration graph of space "${violation.spaceId}" are not run.`,
        nextActions: repairActions(violation.spaceId, violation.dirName),
      };
    case 'sameSourceAndTarget':
      return {
        space: violation.spaceId,
        code: 'MIGRATION.CHECK_NOOP_SELF_EDGE',
        where: packageRelative(violation.spaceId, violation.dirName),
        why: `Migration "${violation.dirName}" in space "${violation.spaceId}" has source equal to target (${violation.hash}) with no data invariant — a true no-op self-edge.`,
        nextActions: [
          chooseAction(
            'Add a data operation if this self-edge was meant to carry a data invariant',
          ),
          chooseAction('Or delete the migration if it is a true no-op'),
        ],
      };
    case 'orphanSpaceDir':
      return isPinnedSpaceFolder(migrationsDir, violation.spaceId)
        ? {
            space: violation.spaceId,
            code: 'MIGRATION.CHECK_ORPHAN_SPACE_DIR',
            where: spaceRelative(violation.spaceId),
            why: `${spaceRelative(violation.spaceId)} holds files \`{bin} contract emit\` wrote for extension "${violation.spaceId}", ${leftoverExtensionClause(leftoverExtensionKind(violation.spaceId, configuredExtensionIds), true)}.`,
            nextActions: [
              runCommandAction(
                'Run `{bin} contract emit` to delete it, then commit the deletion',
                '{bin} contract emit',
              ),
              ...(leftoverExtensionKind(violation.spaceId, configuredExtensionIds) === 'removed'
                ? [chooseAction('Or add the extension back to `extensions`')]
                : []),
            ],
          }
        : {
            space: violation.spaceId,
            code: 'MIGRATION.CHECK_ORPHAN_SPACE_DIR',
            where: spaceRelative(violation.spaceId),
            why: `${spaceRelative(violation.spaceId)} is not one of Prisma's folders. Prisma treats every folder under the migrations folder as belonging to an extension, and no extension in \`extensions\` is called "${violation.spaceId}".`,
            nextActions: [
              chooseAction('Move the folder out of the migrations folder, or remove it'),
            ],
          };
    case 'declaredButUnmigrated':
      return {
        space: violation.spaceId,
        code: 'MIGRATION.CHECK_DECLARED_BUT_UNMIGRATED',
        where: spaceRelative(violation.spaceId),
        why: `Extension "${violation.spaceId}" is declared in \`extensions\` but has no on-disk migrations directory.`,
        nextActions: [
          runCommandAction(
            'Re-emit the extension contract-space artefacts, then plan its migrations',
            '{bin} contract emit',
          ),
          chooseAction('Or remove the extension from `extensions` if it is unused'),
        ],
      };
    case 'headRefMissing':
      return {
        space: violation.spaceId,
        code: 'MIGRATION.CHECK_HEAD_REF_MISSING',
        where: refRelative(violation.spaceId, 'head'),
        why: `Head ref \`refs/head.json\` is missing for contract space "${violation.spaceId}".`,
        nextActions: [
          runCommandAction(
            "Write the extension's head ref and migrations again from the installed extension",
            '{bin} contract emit',
          ),
          chooseAction('Or restore `refs/head.json` from version control'),
        ],
      };
    case 'headRefNotInGraph':
      return {
        space: violation.spaceId,
        code: 'MIGRATION.CHECK_HEAD_REF_NOT_IN_GRAPH',
        where: refRelative(violation.spaceId, 'head'),
        why: `Head ref ${violation.hash} for contract space "${violation.spaceId}" is not present in its migration graph.`,
        nextActions: [
          runCommandAction(
            "Write the extension's head ref and migrations again from the installed extension",
            '{bin} contract emit',
          ),
          chooseAction('Or restore the missing migration package from version control'),
        ],
      };
    case 'refUnreadable':
      return {
        space: violation.spaceId,
        code: 'MIGRATION.CHECK_REF_UNREADABLE',
        where: refRelative(violation.spaceId, violation.refName),
        why: `Ref "${violation.refName}" for contract space "${violation.spaceId}" is unreadable: ${violation.detail}`,
        nextActions: [chooseAction('Repair or remove the corrupt ref file')],
      };
    case 'targetMismatch':
      return {
        space: violation.spaceId,
        code: 'MIGRATION.CHECK_TARGET_MISMATCH',
        where: spaceRelative(violation.spaceId),
        why: `Contract space "${violation.spaceId}" targets "${violation.actual}" but the project targets "${violation.expected}".`,
        nextActions: [
          chooseAction('Update the extension to target the configured database'),
          chooseAction('Or change the project target'),
        ],
      };
    case 'disjointness':
      return {
        space: 'app',
        code: 'MIGRATION.CHECK_SPACE_DISJOINTNESS_VIOLATION',
        where: migrationPathRelative(migrationsDir),
        why: `Storage element "${violation.element}" is claimed by multiple contract spaces: ${violation.claimedBy.join(', ')}.`,
        nextActions: [
          chooseAction(
            'Update the contracts so each storage element is owned by exactly one contract space',
          ),
        ],
      };
    case 'contractUnreadable':
      return {
        space: violation.spaceId,
        code: 'MIGRATION.CHECK_CONTRACT_UNREADABLE',
        where:
          violation.hash === undefined
            ? refRelative(violation.spaceId, 'head')
            : migrationPathRelative(
                join(contractSnapshotDir(migrationsDir, violation.hash), 'contract.json'),
              ),
        why: `The head contract snapshot of space "${violation.spaceId}" is unreadable: ${violation.detail}`,
        nextActions:
          violation.hash === undefined
            ? [
                runCommandAction(
                  "Write the extension's head ref and head snapshot again from the installed extension",
                  '{bin} contract emit',
                ),
              ]
            : snapshotRepairActions({
                spaceId: violation.spaceId,
                hash: violation.hash,
                headHash: violation.hash,
                headReachedByMigration: false,
                migrationsDir,
                invocation,
              }),
      };
    case 'duplicateMigrationHash':
      return {
        space: violation.spaceId,
        code: 'MIGRATION.CHECK_DUPLICATE_MIGRATION_HASH',
        where: spaceRelative(violation.spaceId),
        why: `Multiple migrations in space "${violation.spaceId}" share migrationHash "${violation.migrationHash}" (${violation.dirNames.join(', ')}).`,
        nextActions: [
          chooseAction('Re-emit one of the conflicting packages so each migrationHash is unique'),
        ],
      };
    default: {
      const later: FutureCase = violation.kind;
      throw new InvariantError(`The integrity check found a violation of kind "${later}".`);
    }
  }
}
