import type { Diagnostic } from '@prisma/cli-engine/protocol';
import type { UnrecordedSnapshot } from '../control-api/types';
import { displayPath } from '../orm/migration/paths';

/**
 * Warns, before `command` applies the application's and the extensions' migrations (it may already have brought Prisma's own records up to date), about a migration on its path whose contract snapshot is present but cannot be read. A successful run reports the warning on its envelope, and a failed one on its error, so it is worded for a run that may not have applied the migration.
 */
export function unrecordedSnapshotWarning(
  add: (diagnostic: Diagnostic) => void,
  command: string,
  cwd: string,
): (unrecorded: UnrecordedSnapshot) => void {
  return (unrecorded) => {
    const path = displayPath(unrecorded.path, cwd);
    const reason = unrecorded.reason.replaceAll(unrecorded.path, path);
    add({
      code: 'MIGRATION.SNAPSHOT_UNRECORDED',
      severity: 'warn',
      summary: `Could not read the contract snapshot ${path}, where the migration ${unrecorded.spaceId}/${unrecorded.dirName} ends`,
      why: `${reason}. When ${command} applies that migration, the database records no contract for it, unless it already holds one for the same contract, for example from an earlier migration that reached it; without one, Prisma Studio and the Console cannot show the schema it leads to, nor what the next migration changes. Restoring the snapshot repairs only the file: it does not record the contract for a migration already applied.`,
      nextActions: [{ kind: 'user-choice', label: 'Restore the file from version control' }],
      where: { path },
      meta: { spaceId: unrecorded.spaceId, dirName: unrecorded.dirName },
    });
  };
}
