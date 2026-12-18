import type { Block } from '@prisma/cli-engine';
import type { Diagnostic } from '@prisma/cli-engine/protocol';
import { basename, dirname, relative } from 'pathe';
import type { RemovedSpaceFolder } from '../control-api/operations/contract-space-seed-phase';

/** Names the folders the seed phase removed because their extension is no longer in `extensions`. */
export function removedSpaceFolderBlocks(
  folders: readonly RemovedSpaceFolder[],
  cwd: string,
): readonly Block[] {
  if (folders.length === 0) return [];
  const one = folders.length === 1;
  const paths = folders.map(({ path }) => relative(cwd, path)).join(', ');
  const extensions = folders.map(({ spaceId }) => `"${spaceId}"`).join(', ');
  const snapshots = relative(cwd, `${dirname(folders[0]?.path ?? cwd)}/snapshots`);
  return [
    {
      kind: 'summary',
      status: 'info',
      text: `Removed ${paths}, which \`{bin} contract emit\` wrote for ${one ? 'extension' : 'extensions'} ${extensions}. ${one ? 'That extension is' : 'Those extensions are'} no longer in \`extensions\`. Commit the deletion. Keep ${snapshots}/: databases still record ${one ? 'the extension' : 'them'} until their next migration.`,
    },
  ];
}

/** A folder of an extension no longer in `extensions` that the seed phase could not delete. */
export function spaceFolderNotRemovedDiagnostic(
  folder: RemovedSpaceFolder & { readonly reason: string },
  cwd: string,
): Diagnostic {
  const path = relative(cwd, folder.path);
  const hidden = basename(folder.path).startsWith('.');
  return {
    code: 'MIGRATION.SPACE_FOLDER_NOT_REMOVED',
    severity: 'warn',
    summary: `Could not delete ${path}, the folder for extension "${folder.spaceId}", which is no longer in \`extensions\``,
    why: `${folder.reason.replace(/([^.])$/, '$1.')} ${
      hidden
        ? `Prisma renamed the folder to ${path}, which no command reads, but could not finish deleting it.`
        : 'Until it is deleted, `{bin} db migrate`, `{bin} db update`, `{bin} db verify` and `{bin} migration plan` stop with an error about it.'
    } Delete the folder, or run \`{bin} contract emit\` again.`,
    nextActions: [],
    meta: { spaceId: folder.spaceId, path: folder.path },
  };
}
