import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'pathe';

const PUBLISHED_IMPORT = "from 'prisma/config'";

/**
 * Points the `prisma.config.ts` init wrote at the engine. The published `prisma` package
 * re-exports `definePrismaConfig` from the engine as `prisma/config`, but it is built in another
 * repository, so a project installed from this workspace's tarballs lists the engine itself.
 */
export function importDefinePrismaConfigFromEngine(projectDir: string): void {
  const path = join(projectDir, 'prisma.config.ts');
  const config = readFileSync(path, 'utf-8');
  if (!config.includes(PUBLISHED_IMPORT)) {
    throw new Error(`${path} does not import definePrismaConfig ${PUBLISHED_IMPORT}`);
  }
  writeFileSync(path, config.replace(PUBLISHED_IMPORT, "from '@prisma/cli-engine'"), 'utf-8');
}
