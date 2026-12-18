import { existsSync } from 'node:fs';
import { join } from 'pathe';

/** Whether `migrations/<spaceId>/` holds `refs/head.json`, as the folders `contract emit` writes for an extension's space do. Emit removes such a folder once no configured extension has the space, and never any other. */
export function isPinnedSpaceFolder(migrationsDir: string, spaceId: string): boolean {
  return existsSync(join(migrationsDir, spaceId, 'refs', 'head.json'));
}
