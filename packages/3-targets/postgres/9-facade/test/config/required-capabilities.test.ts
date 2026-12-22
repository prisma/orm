import { readFile, rm, writeFile } from 'node:fs/promises';
import { executeContractEmit } from '@internal/cli/contract-emit';
import type { PrismaConfig } from '@internal/config/config-types';
import { defineConfig as coreDefineConfig } from '@internal/config/config-types';
import { createControlStack } from '@internal/framework-components/control';
import { hasPslInterpreter } from '@internal/psl-parser/interpret';
import { bindPslSchema, contractSourceContextFromControlStack } from '@internal/psl-parser/test';
import { prismaContract } from '@internal/sql-contract-psl/provider';
import { typescriptContract } from '@internal/sql-contract-ts/config-types';
import { PG_INT_CODEC_ID, PG_TEXT_CODEC_ID } from '@internal/target-postgres/codec-ids';
import postgresPackRef from '@internal/target-postgres/pack';
import { postgresCapabilitiesByVersion } from '@internal/target-postgres/server-version';
import { postgresCreateNamespace } from '@internal/target-postgres/types';
import { ifDefined } from '@internal/utils/defined';
import { join, resolve } from 'pathe';
import { afterEach, describe, expect, it } from 'vitest';
import { contractTypesModule, controlComponents } from '../../src/config/components';
import { defineConfig } from '../../src/config/define-config';
import { capabilityMixins } from '../../src/contract/capability-mixins';
import { postgres17, postgres18, postgresDriver } from '../../src/contract/contract-capabilities';
import { defineContract } from '../../src/contract/define-contract';
import type { RequiredCapabilities } from '../../src/exports/config';
import { createPostgresControlClient } from '../../src/exports/control';
import { scratchDir } from '../support/scratch';

const removedKeys = ['db.orderBy', 'db.limit', 'db.enums'];

const tempDirs: string[] = [];

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

async function schemaDir(
  models = 'model User {\n  id Int @id\n}\n',
): Promise<{ readonly dir: string; readonly schemaPath: string }> {
  const dir = await scratchDir('postgres-required-capabilities-');
  tempDirs.push(dir);
  const schemaPath = join(dir, 'contract.prisma');
  await writeFile(schemaPath, `// use prisma-8\n${models}`, 'utf-8');
  return { dir, schemaPath };
}

async function emitted(
  config: PrismaConfig<'sql', 'postgres'>,
  outputPath: string,
): Promise<{
  readonly requiredCapabilities: readonly string[];
  readonly warnings: readonly unknown[];
}> {
  const result = await executeContractEmit({ config, cwd: outputPath, outputPath });
  const contract = JSON.parse(await readFile(join(outputPath, 'contract.json'), 'utf-8'));
  return {
    requiredCapabilities: contract.requiredCapabilities,
    warnings: result.sourceWarnings ?? [],
  };
}

async function emittedCapabilities(
  config: PrismaConfig<'sql', 'postgres'>,
  outputPath: string,
): Promise<readonly string[]> {
  return (await emitted(config, outputPath)).requiredCapabilities;
}

function expectNoRemovedKeys(capabilities: readonly string[]) {
  expect(capabilities.filter((key) => removedKeys.includes(key))).toEqual([]);
}

const withTheDriver = ['conn.interactiveTransactions', ...postgresCapabilitiesByVersion[18]];

describe('the contract entry of the config', () => {
  const stateTheList =
    "State the capabilities your contract requires in requiredCapabilities beside the contract path './prisma/contract.prisma' in the config.";

  it('takes a Prisma schema path that lists no required capabilities, since the schema lists them in its block', () => {
    expect(() => defineConfig({ contract: './prisma/contract.prisma' })).not.toThrow();
    expect(() => defineConfig({ contract: { path: './prisma/contract.prisma' } })).not.toThrow();
  });

  it('refuses an empty list', () => {
    expect(() =>
      defineConfig({ contract: { path: './prisma/contract.prisma', requiredCapabilities: [] } }),
    ).toThrow(
      expect.objectContaining({
        message: `${stateTheList} The list is empty. List them in a capabilities block in your schema instead: delete requiredCapabilities beside the contract path './prisma/contract.prisma' in the config, and add this to your schema:\n\ncapabilities {\n  +postgres18\n  +postgresDriver\n}`,
      }),
    );
  });

  it('refuses a capability set, as the removed capabilities option took, as not a list', () => {
    expect(() =>
      defineConfig({
        contract: {
          path: './prisma/contract.prisma',
          requiredCapabilities: { db: { returning: true } } as unknown as ['db.returning'],
        },
      }),
    ).toThrow(
      expect.objectContaining({
        message:
          "requiredCapabilities beside the contract path './prisma/contract.prisma' in the config is not a list. State the capabilities your contract requires as a list of capability keys.",
      }),
    );
  });

  it('refuses a list for a TypeScript contract, which lists its own in defineContract', () => {
    expect(() =>
      defineConfig({
        contract: { path: './prisma/contract.ts', requiredCapabilities: postgres18 } as never,
      }),
    ).toThrow(
      expect.objectContaining({
        message:
          'The TypeScript contract "./prisma/contract.ts" lists the capabilities it requires in defineContract. Remove requiredCapabilities from its contract entry in the config.',
      }),
    );
  });

  it('gives the target, the control adapter and the control driver no capabilities, so emit adds nothing to what the source writes', () => {
    const config = defineConfig({
      contract: { path: './prisma/contract.prisma', requiredCapabilities: postgres17 },
    });
    expect(
      [config.target, config.adapter, config.driver].map(
        (component) => component !== undefined && Object.hasOwn(component, 'capabilities'),
      ),
    ).toEqual([false, false, false]);
  });
});

describe('contract emit', () => {
  it('writes exactly the list a Prisma schema contract states', async () => {
    const { dir, schemaPath } = await schemaDir();

    const capabilities = await emittedCapabilities(
      defineConfig({
        contract: {
          path: schemaPath,
          requiredCapabilities: [...postgres18, ...postgresDriver, 'conn.pipelining'],
        },
      }),
      dir,
    );

    expect(capabilities).toEqual([...withTheDriver, 'conn.pipelining'].sort());
    expectNoRemovedKeys(capabilities);
  });

  it('writes a database capability no PostgreSQL version provides as it is, for signing to refuse', async () => {
    const { dir, schemaPath } = await schemaDir();

    const capabilities = await emittedCapabilities(
      defineConfig({
        contract: {
          path: schemaPath,
          requiredCapabilities: [...postgres18, ...postgresDriver, 'db.notAThing'],
        },
      }),
      dir,
    );

    expect(capabilities).toEqual([...withTheDriver, 'db.notAThing'].sort());
  });

  it('writes exactly the list of a TypeScript contract, nothing added', async () => {
    const dir = await scratchDir('postgres-required-capabilities-');
    tempDirs.push(dir);

    const capabilities = await emittedCapabilities(
      defineConfig({
        contract: `${resolve(import.meta.dirname, 'fixtures', 'required-list-contract')}.ts`,
      }),
      dir,
    );

    expect(capabilities).toEqual([
      'conn.interactiveTransactions',
      'conn.pipelining',
      ...postgresCapabilitiesByVersion[16].filter((key) => key !== 'db.returning'),
    ]);
    expectNoRemovedKeys(capabilities);
  });
});

const block = 'capabilities {\n  +postgres18\n  +postgresDriver\n}';
const blockMissing = `State the capabilities your contract requires in a capabilities block in your schema. The schema has none, and the config lists none. Add this to your schema:\n\n${block}`;

function invalidArgument(message: string) {
  return expect.objectContaining({ code: 'CONTRACT.ARGUMENT_INVALID', message });
}

describe('a contract that lists no required capabilities', () => {
  it.each([
    ['a bare path', (schemaPath: string) => schemaPath],
    ['an entry without the list', (schemaPath: string) => ({ path: schemaPath })],
  ])(
    'is refused for a Prisma schema given as %s when the contract is loaded, with the block to add',
    async (_, contractOf) => {
      const { dir, schemaPath } = await schemaDir();
      const config = defineConfig({ contract: contractOf(schemaPath) });

      await expect(emitted(config, dir)).rejects.toMatchObject({
        code: 'CONTRACT.SOURCE_LOAD_FAILED',
        meta: {
          diagnostics: [
            expect.objectContaining({ code: 'CONTRACT.ARGUMENT_INVALID', message: blockMissing }),
          ],
        },
      });
    },
  );

  it('is refused by the editor’s interpretation of a Prisma schema, with the block to add', () => {
    const source = defineConfig({ contract: 'contract.prisma' }).contract?.source;
    if (source === undefined || !hasPslInterpreter(source)) {
      throw new Error('defineConfig dropped the interpreter');
    }
    const context = contractSourceContextFromControlStack(createControlStack(controlComponents));
    const bound = bindPslSchema('// use prisma-8\nmodel User {\n  id Int @id\n}\n', {
      sourceId: 'contract.prisma',
      context,
      ...ifDefined('capabilityMixins', source.capabilityMixins),
    });

    const result = source.interpret(bound, context);

    expect(result.ok ? [] : result.failure.diagnostics.map(({ message }) => message)).toEqual([
      blockMissing,
    ]);
  });

  describe('defineContract refuses it, with the line to add', () => {
    const fix =
      "Write this in defineContract, with its import:\n\nrequiredCapabilities: [...postgres18, ...postgresDriver]\n\nimport { postgres18, postgresDriver } from '@internal/postgres/contract-builder';";

    it('with no list', () => {
      expect(() => defineContract({} as never)).toThrow(
        invalidArgument(
          `State the capabilities your contract requires in requiredCapabilities in defineContract. The list is missing. ${fix}`,
        ),
      );
    });

    it('with an empty list', () => {
      expect(() => defineContract({ requiredCapabilities: [] })).toThrow(
        invalidArgument(
          `State the capabilities your contract requires in requiredCapabilities in defineContract. The list is empty. ${fix}`,
        ),
      );
    });
  });
});

describe('contract emit for a contract source the author builds', () => {
  const prismaSchemaSource = (
    schemaPath: string,
    options: {
      readonly requiredCapabilities?: RequiredCapabilities;
      readonly capabilityMixins?: typeof capabilityMixins;
    } = {},
  ) =>
    prismaContract(schemaPath, {
      target: postgresPackRef,
      createNamespace: postgresCreateNamespace,
      enumInferenceCodecs: { text: PG_TEXT_CODEC_ID, int: PG_INT_CODEC_ID },
      ...ifDefined('requiredCapabilities', options.requiredCapabilities),
      ...ifDefined('capabilityMixins', options.capabilityMixins),
    });

  it('reads a block that includes the mixins it is given, and warns nothing', async () => {
    const { dir, schemaPath } = await schemaDir(
      'capabilities {\n  +postgres17\n  +postgresDriver\n}\n\nmodel User {\n  id Int @id\n}\n',
    );

    const result = await emitted(
      defineConfig({ contract: prismaSchemaSource(schemaPath, { capabilityMixins }) }),
      dir,
    );

    expect(result).toEqual({
      requiredCapabilities: ['conn.interactiveTransactions', ...postgresCapabilitiesByVersion[17]],
      warnings: [],
    });
  });

  it('leaves an empty list given to prismaContract as written', async () => {
    const { dir, schemaPath } = await schemaDir();

    const result = await emitted(
      defineConfig({ contract: prismaSchemaSource(schemaPath, { requiredCapabilities: [] }) }),
      dir,
    );

    expect(result).toEqual({ requiredCapabilities: [], warnings: [] });
  });

  it('writes exactly the capabilities prismaContract is given', async () => {
    const { dir, schemaPath } = await schemaDir();

    const result = await emitted(
      defineConfig({
        contract: prismaSchemaSource(schemaPath, {
          requiredCapabilities: [...postgres17, ...postgresDriver],
        }),
      }),
      dir,
    );

    expect(result).toEqual({
      requiredCapabilities: ['conn.interactiveTransactions', ...postgresCapabilitiesByVersion[17]],
      warnings: [],
    });
  });

  it('writes exactly the list of typescriptContract of a contract that lists it', async () => {
    const dir = await scratchDir('postgres-required-capabilities-');
    tempDirs.push(dir);

    const result = await emitted(
      defineConfig({
        contract: typescriptContract(defineContract({ requiredCapabilities: postgres17 })),
      }),
      dir,
    );

    expect(result).toEqual({
      requiredCapabilities: postgresCapabilitiesByVersion[17],
      warnings: [],
    });
  });
});

describe('contract emit for a Prisma schema with a capabilities block', () => {
  const usualBlock =
    'capabilities {\n  +postgres17\n  +postgresDriver\n}\n\nmodel User {\n  id Int @id\n}\n';
  const listedByPostgres17 = ['conn.interactiveTransactions', ...postgresCapabilitiesByVersion[17]];

  async function emittedJson(config: PrismaConfig<'sql', 'postgres'>, dir: string) {
    const result = await executeContractEmit({ config, cwd: dir, outputPath: dir });
    return {
      contract: JSON.parse(await readFile(join(dir, 'contract.json'), 'utf-8')),
      warnings: result.sourceWarnings ?? [],
    };
  }

  it('writes the list and profile hash of the TypeScript contract that spreads the same lists, and warns nothing', async () => {
    const { dir, schemaPath } = await schemaDir(usualBlock);
    const typescriptDir = await scratchDir('postgres-required-capabilities-');
    tempDirs.push(typescriptDir);

    const fromBlock = await emittedJson(defineConfig({ contract: { path: schemaPath } }), dir);
    const fromTypescript = await emittedJson(
      defineConfig({
        contract: typescriptContract(
          defineContract({ requiredCapabilities: [...postgres17, ...postgresDriver] }),
        ),
      }),
      typescriptDir,
    );

    expect({
      requiredCapabilities: fromBlock.contract.requiredCapabilities,
      profileHash: fromBlock.contract.profileHash,
      warnings: fromBlock.warnings,
    }).toEqual({
      requiredCapabilities: listedByPostgres17,
      profileHash: fromTypescript.contract.profileHash,
      warnings: [],
    });
  });

  it('refuses a block and a list in the config, even an equal one, naming both and the line to delete', async () => {
    const { dir, schemaPath } = await schemaDir(usualBlock);

    const refused = await executeContractEmit({
      config: defineConfig({
        contract: { path: schemaPath, requiredCapabilities: [...postgres17, ...postgresDriver] },
      }),
      cwd: dir,
      outputPath: dir,
    }).catch((error: unknown) => error);

    expect(JSON.stringify(refused)).toContain(
      `Your contract lists the capabilities it requires twice: in the capabilities block of contract.prisma, and in requiredCapabilities beside the contract path '${schemaPath}' in the config.`,
    );
  });

  it('reads a block in the normal form through the framework defineConfig, which supplies no mixins', async () => {
    const { dir, schemaPath } = await schemaDir(
      `capabilities {\n${listedByPostgres17.map((key) => `  ${key}`).join('\n')}\n}\n\nmodel User {\n  id Int @id\n}\n`,
    );
    const config = coreDefineConfig({
      ...controlComponents,
      contract: {
        ...prismaContract(schemaPath, {
          target: postgresPackRef,
          createNamespace: postgresCreateNamespace,
          enumInferenceCodecs: { text: PG_TEXT_CODEC_ID, int: PG_INT_CODEC_ID },
        }),
        typesModule: contractTypesModule,
      },
    });

    const typescriptDir = await scratchDir('postgres-required-capabilities-');
    tempDirs.push(typescriptDir);

    const result = await emittedJson(config, dir);
    const fromTypescript = await emittedJson(
      defineConfig({
        contract: typescriptContract(
          defineContract({ requiredCapabilities: [...postgres17, ...postgresDriver] }),
        ),
      }),
      typescriptDir,
    );

    expect({
      requiredCapabilities: result.contract.requiredCapabilities,
      profileHash: result.contract.profileHash,
    }).toEqual({
      requiredCapabilities: listedByPostgres17,
      profileHash: fromTypescript.contract.profileHash,
    });
  });
});

describe('the control client', () => {
  it('emits the list a Prisma schema contract states, which its source carries', async () => {
    const { dir, schemaPath } = await schemaDir();
    const { contract } = defineConfig({
      contract: { path: schemaPath, requiredCapabilities: [...postgres18, ...postgresDriver] },
    });
    if (contract?.typesModule === undefined) throw new Error('defineConfig set no contract');

    const client = createPostgresControlClient();
    try {
      const emitted = await client.emit({
        contractConfig: {
          source: contract.source,
          output: join(dir, 'contract.json'),
          typesModule: contract.typesModule,
        },
      });
      if (!emitted.ok) throw new Error(emitted.failure.summary);
      expect(JSON.parse(emitted.value.contractJson).requiredCapabilities).toEqual(withTheDriver);
    } finally {
      await client.close();
    }
  });
});
