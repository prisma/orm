import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Contract } from '@internal/contract/types';
import { createControlStack } from '@internal/framework-components/control';
import { defineConfig } from '@internal/postgres/config';
import { postgres18, postgresDriver } from '@internal/postgres/contract-builder';
import { contractSourceContextFromControlStack } from '@internal/psl-parser/test';
import type { SqlStorage } from '@internal/sql-contract/types';
import postgisControl from '../src/exports/control';

/** Loads a Prisma schema the way `prisma.config.ts` does, with PostGIS in its extensions. */
export async function loadPslContract(schema: string): Promise<Contract<SqlStorage>> {
  const dir = await mkdtemp(join(tmpdir(), 'postgis-psl-'));
  try {
    const schemaPath = join(dir, 'schema.prisma');
    await writeFile(schemaPath, `// use prisma-8\n${schema}`);
    const config = defineConfig({
      contract: { path: schemaPath, requiredCapabilities: [...postgres18, ...postgresDriver] },
      extensions: [postgisControl],
    });
    const result = await config.contract?.source.load(
      contractSourceContextFromControlStack(createControlStack(config), {
        resolvedInputs: [schemaPath],
      }),
    );
    if (result === undefined || !result.ok) {
      throw new Error(`The contract did not load: ${JSON.stringify(result, null, 2)}`);
    }
    return result.value as Contract<SqlStorage>;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
