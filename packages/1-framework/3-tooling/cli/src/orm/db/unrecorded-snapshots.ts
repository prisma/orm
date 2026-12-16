import type { EngineEvent } from '@prisma/cli-engine';
import type { Diagnostic } from '@prisma/cli-engine/protocol';
import type { UnrecordedSnapshot } from '../../control-api/types';
import { chooseAction } from '../../utils/next-actions';
import { displayPath } from '../migration/paths';

/**
 * Collects each migration a run applies whose contract snapshot is present but cannot be read. A successful run shows them among its result's warnings; a failed one reports them as `warn` messages, which come before its error.
 */
export function unrecordedSnapshotsCollector(
  report: (event: EngineEvent) => void,
  command: string,
  cwd: string,
) {
  const collected: UnrecordedSnapshot[] = [];
  const why = (unrecorded: UnrecordedSnapshot, applied: string): string => {
    const shown = displayPath(unrecorded.path, cwd);
    const problem = unrecorded.reason.includes(unrecorded.path)
      ? `Its contract snapshot cannot be read: ${unrecorded.reason.replaceAll(unrecorded.path, shown)}`
      : `Its contract snapshot ${shown} cannot be read: ${unrecorded.reason}`;
    return `${problem}. ${command} ${applied} without its contract, so Prisma Studio and the Console cannot show the schema it leads to.`;
  };
  return {
    onUnrecordedSnapshot: (unrecorded: UnrecordedSnapshot): void => {
      collected.push(unrecorded);
    },
    diagnostics: (): readonly Diagnostic[] =>
      collected.map((unrecorded) => ({
        code: 'MIGRATION.CONTRACT_NOT_STORED',
        severity: 'warn',
        summary: `The contract of migration ${unrecorded.spaceId}/${unrecorded.dirName} was not stored`,
        why: why(unrecorded, 'applied the migration'),
        nextActions: [chooseAction('Restore the snapshot from version control')],
        meta: {
          spaceId: unrecorded.spaceId,
          dirName: unrecorded.dirName,
          path: unrecorded.path,
          reason: unrecorded.reason,
        },
      })),
    reportCollected: (): void => {
      for (const unrecorded of collected) {
        report({
          kind: 'message',
          severity: 'warn',
          text: `The contract of migration ${unrecorded.spaceId}/${unrecorded.dirName} is not stored. ${why(unrecorded, 'applies the migration')}`,
        });
      }
    },
  };
}
