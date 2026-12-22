import type { Block } from '@prisma/cli-engine';
import type { Diagnostic } from '@prisma/cli-engine/protocol';
import { basename, dirname, relative } from 'pathe';
import type { RemovedSpaceFolder } from '../control-api/operations/contract-space-seed-phase';
import {
  byLeftoverExtensionKind,
  leftoverExtensionClause,
  leftoverExtensionKind,
} from '../utils/leftover-extension';
import { type CliInvocation, cliCommand } from '../utils/printed-command';

/** Names the folders the seed phase removed: their extension is no longer in `extensions`, or its package no longer keeps its own migrations. */
export function removedSpaceFolderBlocks(
  folders: readonly RemovedSpaceFolder[],
  cwd: string,
  configuredExtensionIds: ReadonlySet<string>,
): readonly Block[] {
  if (folders.length === 0) return [];
  const snapshots = relative(cwd, `${dirname(folders[0]?.path ?? cwd)}/snapshots`);
  return byLeftoverExtensionKind(folders, ({ spaceId }) => spaceId, configuredExtensionIds).map(
    ({ kind, items }): Block => {
      const one = items.length === 1;
      const paths = items.map(({ path }) => relative(cwd, path)).join(', ');
      const extensions = items.map(({ spaceId }) => `"${spaceId}"`).join(', ');
      const why =
        kind === 'removed'
          ? `${one ? 'That extension is' : 'Those extensions are'} no longer in \`extensions\`.`
          : `${one ? 'Its package no longer keeps its' : 'Their packages no longer keep their'} own migrations, so the ${one ? 'folder is' : 'folders are'} not needed.`;
      return {
        kind: 'summary',
        status: 'info',
        text: `Removed ${paths}, which \`{bin} contract emit\` wrote for ${one ? 'extension' : 'extensions'} ${extensions}. ${why} Commit the deletion. Keep ${snapshots}/: databases still record ${one ? 'the extension' : 'them'} until their next migration.`,
      };
    },
  );
}

/** A folder the seed phase could not delete. */
export function spaceFolderNotRemovedDiagnostic(
  folder: RemovedSpaceFolder & { readonly reason: string },
  cwd: string,
  configuredExtensionIds: ReadonlySet<string>,
  invocation: CliInvocation,
): Diagnostic {
  const path = relative(cwd, folder.path);
  const hidden = basename(folder.path).startsWith('.');
  return {
    code: 'MIGRATION.SPACE_FOLDER_NOT_REMOVED',
    severity: 'warn',
    summary: `Could not delete ${path}, the folder for extension "${folder.spaceId}", ${leftoverExtensionClause(leftoverExtensionKind(folder.spaceId, configuredExtensionIds), true)}`,
    why: `${folder.reason.replace(/([^.])$/, '$1.')} ${
      hidden
        ? `Prisma renamed the folder to ${path}, which no command reads, but could not finish deleting it.`
        : `Until it is deleted, \`${cliCommand(invocation, 'db migrate')}\`, \`${cliCommand(invocation, 'db update')}\`, \`${cliCommand(invocation, 'db verify')}\` and \`${cliCommand(invocation, 'migration plan')}\` stop with an error about it.`
    } Delete the folder, or run \`{bin} contract emit\` again.`,
    nextActions: [],
    meta: { spaceId: folder.spaceId, path: folder.path },
  };
}
