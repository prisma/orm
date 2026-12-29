import { compareWithOpsSource } from '@internal/migration-tools/migration-reading';
import { join } from 'pathe';
import type { OrderedResolution } from './run-migration';

/** The directory of the first migration to apply whose `migration.ts` changed since its `ops.json` was written from it. */
export async function migrationWithOpsOutOfDate(
  resolutions: readonly OrderedResolution[],
  migrationsDir: string,
): Promise<string | undefined> {
  for (const { spaceId, entry } of resolutions) {
    for (const { dirName, migrationHash } of entry.migrationEdges) {
      const directory = join(migrationsDir, spaceId, dirName);
      if ((await compareWithOpsSource(directory, migrationHash)) === 'changed') return directory;
    }
  }
  return undefined;
}
