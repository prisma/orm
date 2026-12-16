import type { Diagnostic } from '@prisma/cli-engine/protocol';
import type { UnrecordedSnapshot } from '../../control-api/types';
import { displayPath } from '../migration/paths';

/** Warns, before `command` applies anything, about a migration it applies whose contract snapshot is present but cannot be read. */
export function unrecordedSnapshotWarning(
  add: (diagnostic: Diagnostic) => void,
  command: string,
  cwd: string,
): (unrecorded: UnrecordedSnapshot) => void {
  return (unrecorded) => {
    const path = displayPath(unrecorded.path, cwd);
    add({
      code: 'MIGRATION.SNAPSHOT_UNRECORDED',
      severity: 'warn',
      summary: `Could not read the contract snapshot ${path}, where the migration ${unrecorded.spaceId}/${unrecorded.dirName} ends`,
      why: `${unrecorded.reason}. ${command} applies that migration, but the database records no contract for it.`,
      nextActions: [{ kind: 'user-choice', label: 'Restore the file from version control' }],
      where: { path },
      meta: { spaceId: unrecorded.spaceId, dirName: unrecorded.dirName },
    });
  };
}
