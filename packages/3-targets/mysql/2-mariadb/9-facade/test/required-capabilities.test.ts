import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { ContractConfig, PrismaConfig } from '@internal/config/config-types';
import { mysqlDriverCapabilities } from '@internal/driver-mysql/capabilities';
import { typescriptContract } from '@internal/sql-contract-ts/config-types';
import { mariadbCapabilitiesByVersion } from '@internal/target-mariadb/server-version';
import { MARIADB_NEWEST_VERSION } from '@internal/target-mariadb/server-version-range';
import { join, resolve } from 'pathe';
import { describe, expect, it } from 'vitest';
import { defineConfig } from '../src/config/define-config';
import { defineContract } from '../src/contract/define-contract';
import { requiredCapabilityLists } from '../src/contract/required-capability-lists';
import * as configExports from '../src/exports/config';
import * as contractBuilderExports from '../src/exports/contract-builder';
import { mariadb10_11 } from '../src/exports/contract-builder';
import { createMariadbControlClient } from '../src/exports/control';

const schemaPath = resolve(import.meta.dirname, 'fixtures/example.prisma');
const scratchRoot = join(import.meta.dirname, '..', '.vitest', 'scratch');
await mkdir(scratchRoot, { recursive: true });
const invalidArgument = (message: string) =>
  expect.objectContaining({ code: 'CONTRACT.ARGUMENT_INVALID', message });

async function emittedCapabilities(config: PrismaConfig<'sql', 'mariadb'>): Promise<unknown> {
  const contract = config.contract;
  if (contract?.typesModule === undefined) throw new Error('defineConfig set no contract');
  const client = createMariadbControlClient();
  try {
    const result = await client.emit({
      contractConfig: {
        source: contract.source,
        output: contract.output ?? 'contract.json',
        typesModule: contract.typesModule,
      },
    });
    if (!result.ok) throw new Error(JSON.stringify(result.failure));
    return JSON.parse(result.value.contractJson).requiredCapabilities;
  } finally {
    await client.close();
  }
}

const theAuthorsList = [...mariadbCapabilitiesByVersion['10.11']].sort();

describe('contract emit writes exactly the list the author states, sorted, leaving out what the stack provides that the author did not list', () => {
  it('for a TypeScript contract', async () => {
    const config = defineConfig({
      contract: `${resolve(import.meta.dirname, 'fixtures/required-list-contract')}.ts`,
    });
    expect(await emittedCapabilities(config)).toEqual(theAuthorsList);
  });

  it('for a Prisma schema contract', async () => {
    const config = defineConfig({
      contract: { path: schemaPath, requiredCapabilities: [...mariadb10_11] },
    });
    expect(await emittedCapabilities(config)).toEqual(theAuthorsList);
  });
});

describe('defineContract refuses a contract that does not list its capabilities', () => {
  const fix =
    "Write this in defineContract, with its import:\n\nrequiredCapabilities: [...mariadb10_11, ...mariadbDriver]\n\nimport { mariadb10_11, mariadbDriver } from '@internal/mariadb/contract-builder';";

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

  it('with a list that is not a list, or holds a key that is not a string', () => {
    expect(() =>
      defineContract({ requiredCapabilities: { db: { jsonAgg: true } } as never }),
    ).toThrow(
      invalidArgument(
        'requiredCapabilities in defineContract is not a list. State the capabilities your contract requires as a list of capability keys.',
      ),
    );
    expect(() => defineContract({ requiredCapabilities: [1] as never })).toThrow(
      invalidArgument(
        'requiredCapabilities in defineContract lists 1, which is not a capability key. A capability key is a string, such as `db.returning`.',
      ),
    );
  });
});

describe('the contract entry of the config', () => {
  const where = `beside the contract path '${schemaPath}' in the config`;
  const block = 'capabilities {\n  +mariadb10_11\n  +mariadbDriver\n}';

  it('takes a Prisma schema given by its path alone, or by an entry with no list, since its schema can list them', () => {
    expect(() => defineConfig({ contract: './prisma/contract.prisma' })).not.toThrow();
    expect(() => defineConfig({ contract: { path: './prisma/contract.prisma' } })).not.toThrow();
  });

  it('refuses a contract that is neither a path nor an entry', () => {
    expect(() => defineConfig({ contract: undefined } as never)).toThrow(
      invalidArgument(
        `The config names no contract. Set contract to the path of a TypeScript contract, such as contract: './prisma/contract.ts', or of a Prisma schema, such as contract: './prisma/contract.prisma', whose capabilities block lists the capabilities the contract requires:\n\n${block}`,
      ),
    );
  });

  it('refuses a Prisma schema entry with an empty list', () => {
    expect(() =>
      defineConfig({ contract: { path: schemaPath, requiredCapabilities: [] } }),
    ).toThrow(
      invalidArgument(
        `State the capabilities your contract requires in requiredCapabilities ${where}. The list is empty. List them in a capabilities block in your schema instead: delete requiredCapabilities ${where}, and add this to your schema:\n\n${block}`,
      ),
    );
  });

  it('refuses a list that is not a list', () => {
    expect(() =>
      defineConfig({
        contract: { path: schemaPath, requiredCapabilities: { db: { jsonAgg: true } } as never },
      }),
    ).toThrow(
      invalidArgument(
        `requiredCapabilities ${where} is not a list. State the capabilities your contract requires as a list of capability keys.`,
      ),
    );
  });

  it('refuses a list for a TypeScript contract, which lists its own in defineContract', () => {
    expect(() =>
      defineConfig({
        contract: { path: './prisma/contract.ts', requiredCapabilities: mariadb10_11 } as never,
      }),
    ).toThrow(
      invalidArgument(
        'The TypeScript contract "./prisma/contract.ts" lists the capabilities it requires in defineContract. Remove requiredCapabilities from its contract entry in the config.',
      ),
    );
  });
});

describe('the lists init writes and refusals show', () => {
  it('are the newest version and the driver, by the names /config and /contract-builder export them under', () => {
    const [newestRow, driver] = requiredCapabilityLists;
    for (const exported of [configExports, contractBuilderExports]) {
      const byName = new Map<string, unknown>(Object.entries(exported));
      expect([byName.get(newestRow ?? ''), byName.get(driver ?? '')]).toEqual([
        mariadbCapabilitiesByVersion[MARIADB_NEWEST_VERSION],
        mysqlDriverCapabilities,
      ]);
    }
  });
});

describe('a Prisma schema that lists its capabilities in a capabilities block', () => {
  const withBlock = resolve(import.meta.dirname, 'fixtures/with-capabilities-block.prisma');

  async function emittedProfile(source: ContractConfig['source']) {
    const typesModule = defineConfig({ contract: withBlock }).contract?.typesModule;
    if (typesModule === undefined) throw new Error('defineConfig set no contract');
    const client = createMariadbControlClient();
    try {
      const result = await client.emit({
        contractConfig: { source, output: 'contract.json', typesModule },
      });
      if (!result.ok) throw new Error(JSON.stringify(result.failure));
      const { requiredCapabilities, profileHash } = JSON.parse(result.value.contractJson);
      return { requiredCapabilities, profileHash };
    } finally {
      await client.close();
    }
  }

  it('writes the list and profile hash of the TypeScript contract that spreads the same lists, in the usual and the normal form', async () => {
    const lists = [...mariadb10_11, ...configExports.mariadbDriver];
    const dir = await mkdtemp(join(scratchRoot, 'capabilities-block-'));
    try {
      const normalForm = join(dir, 'normal-form.prisma');
      await writeFile(
        normalForm,
        `// use prisma-8\ncapabilities {\n${[...new Set(lists)].map((key) => `  ${key}`).join('\n')}\n}\n\nmodel User {\n  id Int @id\n}\n`,
        'utf-8',
      );
      const typescript = await emittedProfile(
        typescriptContract(defineContract({ requiredCapabilities: lists })).source,
      );

      expect({
        usual: await emittedProfile(defineConfig({ contract: withBlock }).contract!.source),
        normal: await emittedProfile(defineConfig({ contract: normalForm }).contract!.source),
      }).toEqual({ usual: typescript, normal: typescript });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('is refused when the config lists them too', async () => {
    await expect(
      emittedCapabilities(
        defineConfig({ contract: { path: withBlock, requiredCapabilities: [...mariadb10_11] } }),
      ),
    ).rejects.toThrow('Your contract lists the capabilities it requires twice');
  });

  it('is refused when the contract is loaded, not when the config is, when neither the schema nor the config lists them', async () => {
    const config = defineConfig({ contract: schemaPath });

    await expect(emittedCapabilities(config)).rejects.toThrow(
      JSON.stringify(
        'State the capabilities your contract requires in a capabilities block in your schema. The schema has none, and the config lists none. Add this to your schema:\n\ncapabilities {\n  +mariadb10_11\n  +mariadbDriver\n}',
      ).slice(1, -1),
    );
  });
});

describe('the mixins /config supplies', () => {
  it('are the lists /config exports, under the same names and with the same keys', () => {
    const lists = Object.entries(configExports).filter(
      ([name, value]) =>
        name !== 'capabilityMixins' &&
        Array.isArray(value) &&
        value.every((key: unknown) => typeof key === 'string'),
    );

    expect(configExports.capabilityMixins.map(({ name, keys }) => [name, keys])).toEqual(lists);
  });
});
