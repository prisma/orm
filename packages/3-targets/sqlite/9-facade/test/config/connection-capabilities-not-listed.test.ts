import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { executeContractEmit } from '@internal/cli/contract-emit';
import type { PrismaConfig } from '@internal/config/config-types';
import { join, resolve } from 'pathe';
import { afterEach, describe, expect, it } from 'vitest';
import { defineConfig } from '../../src/config/define-config';
import { sqlite3_38 } from '../../src/exports/contract-builder';

const scratchRoot = join(import.meta.dirname, '../..', '.vitest', 'scratch');
const tempDirs: string[] = [];

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

async function schemaWith(
  text: string,
): Promise<{ readonly dir: string; readonly schemaPath: string }> {
  await mkdir(scratchRoot, { recursive: true });
  const dir = await mkdtemp(join(scratchRoot, 'connection-capabilities-'));
  tempDirs.push(dir);
  const schemaPath = join(dir, 'contract.prisma');
  await writeFile(schemaPath, `// use prisma-8\n${text}model User {\n  id Int @id\n}\n`, 'utf-8');
  return { dir, schemaPath };
}

async function warningsOf(config: PrismaConfig<'sql', 'sqlite'>, dir: string): Promise<unknown> {
  const result = await executeContractEmit({ config, cwd: dir, outputPath: dir });
  return result.sourceWarnings ?? [];
}

const unavailable =
  'Features that need the connection, such as `transaction()`, are unavailable: your contract declares no dependency on any connection capability. To enable them, add';
const otherDriver =
  "If your application connects with another driver, include that driver's list instead.";

function inAList(sourceId: string, where: string, module: string) {
  const imports = `import { sqliteDriver } from '${module}';`;
  return {
    code: 'CONTRACT.CONNECTION_CAPABILITIES_NOT_LISTED',
    message: `${unavailable} \`...sqliteDriver\` to requiredCapabilities ${where}, with its import. ${otherDriver}\n\n${imports}`,
    sourceId,
    severity: 'warning',
    data: { spread: '...sqliteDriver', imports },
  };
}

describe('contract emit for a contract that requires no connection capability', () => {
  it('warns a Prisma schema whose block includes only the database list to include the driver list', async () => {
    const { dir, schemaPath } = await schemaWith('capabilities {\n  +sqlite3_38\n}\n\n');

    expect(await warningsOf(defineConfig({ contract: schemaPath }), dir)).toEqual([
      {
        code: 'CONTRACT.CONNECTION_CAPABILITIES_NOT_LISTED',
        message: `${unavailable} \`+sqliteDriver\` to the \`capabilities\` block in your schema. ${otherDriver}`,
        sourceId: schemaPath,
        severity: 'warning',
        data: { member: '+sqliteDriver' },
      },
    ]);
  });

  it('warns a list beside the schema path in the config to spread the driver list there', async () => {
    const { dir, schemaPath } = await schemaWith('');

    expect(
      await warningsOf(
        defineConfig({ contract: { path: schemaPath, requiredCapabilities: sqlite3_38 } }),
        dir,
      ),
    ).toEqual([
      inAList(
        schemaPath,
        `beside the contract path '${schemaPath}' in the config`,
        '@internal/sqlite/config',
      ),
    ]);
  });

  it('warns a TypeScript contract to spread the driver list in defineContract', async () => {
    const { dir } = await schemaWith('');
    const contractPath = `${resolve(import.meta.dirname, '../fixtures', 'required-list-contract')}.ts`;

    expect(await warningsOf(defineConfig({ contract: contractPath }), dir)).toEqual([
      inAList(contractPath, 'in defineContract', '@internal/sqlite/contract-builder'),
    ]);
  });

  it('warns nothing for a contract that requires a connection capability', async () => {
    const { dir, schemaPath } = await schemaWith(
      'capabilities {\n  +sqlite3_38\n  +sqliteDriver\n}\n\n',
    );

    expect(await warningsOf(defineConfig({ contract: schemaPath }), dir)).toEqual([]);
  });
});
