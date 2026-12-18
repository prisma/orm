import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { executeContractEmit } from '@internal/cli/contract-emit';
import { join } from 'pathe';
import { afterEach, describe, expect, it } from 'vitest';
import { defineConfig } from '../../src/config/define-config';

const scratchRoot = join(import.meta.dirname, '../..', '.vitest', 'scratch');
const tempDirs: string[] = [];

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

describe('contract emit for a contract that requires no connection capability', () => {
  it('emits the database list alone and warns nothing', async () => {
    await mkdir(scratchRoot, { recursive: true });
    const dir = await mkdtemp(join(scratchRoot, 'database-list-only-'));
    tempDirs.push(dir);
    const schemaPath = join(dir, 'contract.prisma');
    await writeFile(
      schemaPath,
      '// use prisma-8\ncapabilities {\n  +mariadb10_11\n}\n\nmodel User {\n  id Int @id\n}\n',
      'utf-8',
    );

    const result = await executeContractEmit({
      config: defineConfig({ contract: schemaPath }),
      cwd: dir,
      outputPath: dir,
    });
    const contract = JSON.parse(await readFile(join(dir, 'contract.json'), 'utf-8'));

    expect({
      connectionCapabilities: contract.requiredCapabilities.filter((key: string) =>
        key.startsWith('conn.'),
      ),
      warnings: result.sourceWarnings ?? [],
    }).toEqual({ connectionCapabilities: [], warnings: [] });
  });
});
