import type { Block } from '@prisma/cli-engine';
import type { Diagnostic } from '@prisma/cli-engine/protocol';
import { basename, relative } from 'pathe';
import type { RemovedSpaceFolder } from '../control-api/operations/contract-space-seed-phase';

/** Names the pinned folders the seed phase removed because no configured extension has their space any more. */
export function removedSpaceFolderBlocks(
  folders: readonly RemovedSpaceFolder[],
  cwd: string,
): readonly Block[] {
  if (folders.length === 0) return [];
  const one = folders.length === 1;
  return [
    {
      kind: 'summary',
      status: 'info',
      text: `Removed the pinned ${one ? 'folder' : 'folders'} of ${folders.map(({ spaceId }) => `space "${spaceId}"`).join(', ')}, which no configured extension has any more.`,
    },
    {
      kind: 'fields',
      rows: folders.map(({ spaceId, path }) => ({
        label: `removed ${spaceId}`,
        value: relative(cwd, path),
      })),
    },
  ];
}

/** A pinned folder of a space no configured extension has that the seed phase could not remove. */
export function spaceFolderNotRemovedDiagnostic(
  folder: RemovedSpaceFolder & { readonly reason: string },
  cwd: string,
  command: string,
): Diagnostic {
  return {
    code: 'MIGRATION.SPACE_FOLDER_NOT_REMOVED',
    severity: 'warn',
    summary: `${command} could not remove ${relative(cwd, folder.path)}, the pinned folder of space "${folder.spaceId}", which no configured extension has any more`,
    why: `${folder.reason} ${
      basename(folder.path).startsWith('.')
        ? 'It is already out of the way: no command reads it as a space.'
        : 'Until it is removed, commands that load the migrations directory refuse it.'
    } Run ${command} again, or remove the folder.`,
    nextActions: [],
    meta: { spaceId: folder.spaceId, path: folder.path },
  };
}
