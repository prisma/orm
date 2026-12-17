import { rm, writeFile } from 'node:fs/promises';
import { executeContractEmit } from '@internal/cli/contract-emit';
import type { PrismaConfig } from '@internal/config/config-types';
import { prismaContract } from '@internal/sql-contract-psl/provider';
import { typescriptContract } from '@internal/sql-contract-ts/config-types';
import { PG_INT_CODEC_ID, PG_TEXT_CODEC_ID } from '@internal/target-postgres/codec-ids';
import postgresPackRef from '@internal/target-postgres/pack';
import { postgresCreateNamespace } from '@internal/target-postgres/types';
import { join, resolve } from 'pathe';
import { afterEach, describe, expect, it } from 'vitest';
import { defineConfig } from '../../src/config/define-config';
import { prisma7Schema } from '../../src/config/prisma7-schema';
import { capabilityMixins } from '../../src/contract/capability-mixins';
import { postgres17, postgresDriver } from '../../src/contract/contract-capabilities';
import { defineContract } from '../../src/contract/define-contract';
import { scratchDir } from '../support/scratch';

const tempDirs: string[] = [];

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

async function newDir(): Promise<string> {
  const dir = await scratchDir('postgres-connection-capabilities-');
  tempDirs.push(dir);
  return dir;
}

async function schemaIn(dir: string, text: string): Promise<string> {
  const schemaPath = join(dir, 'contract.prisma');
  await writeFile(schemaPath, text, 'utf-8');
  return schemaPath;
}

const model = 'model User {\n  id Int @id\n}\n';
const databaseOnlyBlock = `// use prisma-8\ncapabilities {\n  +postgres17\n}\n\n${model}`;

async function warningsOf(
  config: PrismaConfig<'sql', 'postgres'>,
  dir: string,
): Promise<readonly unknown[]> {
  const result = await executeContractEmit({ config, cwd: dir, outputPath: dir });
  return result.sourceWarnings ?? [];
}

const unavailable =
  'Features that need the connection, such as `transaction()`, are unavailable: your contract declares no dependency on any connection capability.';
const otherDriver =
  "If your application connects with another driver, include that driver's list instead.";

function inTheBlock(sourceId: string) {
  return {
    code: 'CONTRACT.CONNECTION_CAPABILITIES_NOT_LISTED',
    message: `${unavailable} To enable them, add \`+postgresDriver\` to the \`capabilities\` block in your schema. ${otherDriver}`,
    sourceId,
    severity: 'warning',
    data: { member: '+postgresDriver' },
  };
}

function inTheBlockOrTheSourceOptions(sourceId: string) {
  return {
    code: 'CONTRACT.CONNECTION_CAPABILITIES_NOT_LISTED',
    message: `${unavailable} To enable them, add the driver's list where your contract's list is written: if you gave the contract source requiredCapabilities, add \`...postgresDriver\` there and \`postgresDriver\` to your import from '@internal/postgres/config'; otherwise add \`+postgresDriver\` to the \`capabilities\` block in your schema, giving the contract source this package's capabilityMixins if it has none. ${otherDriver}`,
    sourceId,
    severity: 'warning',
    data: {
      member: '+postgresDriver',
      spread: '...postgresDriver',
      module: '@internal/postgres/config',
    },
  };
}

function inAList(sourceId: string, where: string, module: string) {
  return {
    code: 'CONTRACT.CONNECTION_CAPABILITIES_NOT_LISTED',
    message: `${unavailable} To enable them, add \`...postgresDriver\` to requiredCapabilities ${where}, and \`postgresDriver\` to your import from '${module}'. ${otherDriver}`,
    sourceId,
    severity: 'warning',
    data: { spread: '...postgresDriver', module },
  };
}

const prismaSchemaSource = (schemaPath: string, requiredCapabilities?: readonly string[]) =>
  prismaContract(schemaPath, {
    target: postgresPackRef,
    createNamespace: postgresCreateNamespace,
    enumInferenceCodecs: { text: PG_TEXT_CODEC_ID, int: PG_INT_CODEC_ID },
    ...(requiredCapabilities === undefined ? {} : { requiredCapabilities }),
  });

describe('contract emit for a contract that requires no connection capability', () => {
  it('warns a Prisma schema whose block includes only the database list to include the driver list', async () => {
    const dir = await newDir();
    const schemaPath = await schemaIn(dir, databaseOnlyBlock);

    expect(await warningsOf(defineConfig({ contract: schemaPath }), dir)).toEqual([
      inTheBlock(schemaPath),
    ]);
  });

  it('warns the same for a block in a prismaContract source given to the config', async () => {
    const dir = await newDir();
    const schemaPath = await schemaIn(dir, databaseOnlyBlock);

    expect(
      await warningsOf(defineConfig({ contract: prismaSchemaSource(schemaPath) }), dir),
    ).toEqual([inTheBlock(schemaPath)]);
  });

  it('warns a prismaContract source given its own rule for a missing list to add the driver list to its block or its options', async () => {
    const dir = await newDir();
    const schemaPath = await schemaIn(dir, databaseOnlyBlock);
    const source = prismaContract(schemaPath, {
      target: postgresPackRef,
      createNamespace: postgresCreateNamespace,
      enumInferenceCodecs: { text: PG_TEXT_CODEC_ID, int: PG_INT_CODEC_ID },
      missingRequiredCapabilities: { kind: 'refuse', message: 'List the capabilities.' },
      capabilityMixins,
    });

    expect(await warningsOf(defineConfig({ contract: source }), dir)).toEqual([
      inTheBlockOrTheSourceOptions(schemaPath),
    ]);
  });

  it('warns a list beside the schema path in the config to spread the driver list there', async () => {
    const dir = await newDir();
    const schemaPath = await schemaIn(dir, `// use prisma-8\n${model}`);

    expect(
      await warningsOf(
        defineConfig({ contract: { path: schemaPath, requiredCapabilities: postgres17 } }),
        dir,
      ),
    ).toEqual([
      inAList(
        schemaPath,
        `beside the contract path '${schemaPath}' in the config`,
        '@internal/postgres/config',
      ),
    ]);
  });

  it('warns a TypeScript contract to spread the driver list in defineContract', async () => {
    const dir = await newDir();
    const contractPath = `${resolve(import.meta.dirname, 'fixtures', 'database-only-contract')}.ts`;

    expect(await warningsOf(defineConfig({ contract: contractPath }), dir)).toEqual([
      inAList(contractPath, 'in defineContract', '@internal/postgres/contract-builder'),
    ]);
  });

  it('warns the same for typescriptContract given to the config', async () => {
    const dir = await newDir();

    expect(
      await warningsOf(
        defineConfig({
          contract: typescriptContract(defineContract({ requiredCapabilities: postgres17 })),
        }),
        dir,
      ),
    ).toEqual([
      inAList('typescriptContract', 'in defineContract', '@internal/postgres/contract-builder'),
    ]);
  });

  it('warns prisma7Schema given its list, a Prisma 7 schema, which has no block, to spread the driver list in the options of its source', async () => {
    const dir = await newDir();
    const schemaPath = join(dir, 'schema.prisma');
    await writeFile(schemaPath, `datasource db {\n  provider = "postgresql"\n}\n${model}`, 'utf-8');

    expect(
      await warningsOf(
        defineConfig({ contract: prisma7Schema(schemaPath, { requiredCapabilities: postgres17 }) }),
        dir,
      ),
    ).toEqual([
      inAList(
        schemaPath,
        'in the options of the contract source given to defineConfig',
        '@internal/postgres/config',
      ),
    ]);
  });

  it('warns a prismaContract source given its list, without a block, to add the driver list to its block or its options', async () => {
    const dir = await newDir();
    const schemaPath = await schemaIn(dir, `// use prisma-8\n${model}`);

    expect(
      await warningsOf(defineConfig({ contract: prismaSchemaSource(schemaPath, postgres17) }), dir),
    ).toEqual([inTheBlockOrTheSourceOptions(schemaPath)]);
  });

  it('warns nothing for a contract that requires a connection capability', async () => {
    const blockDir = await newDir();
    const withDriver = await schemaIn(
      blockDir,
      `// use prisma-8\ncapabilities {\n  +postgres17\n  +postgresDriver\n}\n\n${model}`,
    );
    const listDir = await newDir();
    const listed = await schemaIn(listDir, `// use prisma-8\n${model}`);

    expect({
      block: await warningsOf(defineConfig({ contract: withDriver }), blockDir),
      list: await warningsOf(
        defineConfig({
          contract: { path: listed, requiredCapabilities: [...postgres17, ...postgresDriver] },
        }),
        listDir,
      ),
    }).toEqual({ block: [], list: [] });
  });
});
