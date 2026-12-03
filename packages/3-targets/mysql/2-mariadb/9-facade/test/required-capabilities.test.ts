import type { PrismaConfig } from '@internal/config/config-types';
import { mysqlDriverCapabilities } from '@internal/driver-mysql/capabilities';
import { mariadbCapabilitiesByVersion } from '@internal/target-mariadb/server-version';
import { MARIADB_NEWEST_VERSION } from '@internal/target-mariadb/server-version-range';
import { resolve } from 'pathe';
import { describe, expect, it } from 'vitest';
import { defineConfig } from '../src/config/define-config';
import { defineContract } from '../src/contract/define-contract';
import { requiredCapabilityLists } from '../src/contract/required-capability-lists';
import * as configExports from '../src/exports/config';
import * as contractBuilderExports from '../src/exports/contract-builder';
import { mariadb10_11 } from '../src/exports/contract-builder';
import { createMariadbControlClient } from '../src/exports/control';

const schemaPath = resolve(import.meta.dirname, 'fixtures/example.prisma');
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
  const fix =
    "Write this beside the contract path '<path>' in the config, with its import:\n\nrequiredCapabilities: [...mariadb10_11, ...mariadbDriver]\n\nimport { mariadb10_11, mariadbDriver } from '@internal/mariadb/config';".replace(
      '<path>',
      schemaPath,
    );

  it('refuses a Prisma schema given by its path alone, and shows the entry to write', () => {
    expect(() => defineConfig({ contract: './prisma/contract.prisma' } as never)).toThrow(
      invalidArgument(
        "A Prisma schema lists the capabilities it requires in the config. Replace contract: './prisma/contract.prisma' with:\n\ncontract: { path: './prisma/contract.prisma', requiredCapabilities: [...mariadb10_11, ...mariadbDriver] }\n\nimport { mariadb10_11, mariadbDriver } from '@internal/mariadb/config';",
      ),
    );
  });

  it('refuses a contract that is neither a path nor an entry', () => {
    expect(() => defineConfig({ contract: undefined } as never)).toThrow(
      invalidArgument(
        "The config names no contract. Set contract to the path of a TypeScript contract, such as contract: './prisma/contract.ts', or to a Prisma schema's entry:\n\ncontract: { path: './prisma/contract.prisma', requiredCapabilities: [...mariadb10_11, ...mariadbDriver] }\n\nimport { mariadb10_11, mariadbDriver } from '@internal/mariadb/config';",
      ),
    );
  });

  it('refuses a Prisma schema entry with no list or an empty one', () => {
    expect(() => defineConfig({ contract: { path: schemaPath } } as never)).toThrow(
      invalidArgument(
        `State the capabilities your contract requires in requiredCapabilities ${where}. The list is missing. ${fix}`,
      ),
    );
    expect(() =>
      defineConfig({ contract: { path: schemaPath, requiredCapabilities: [] } }),
    ).toThrow(
      invalidArgument(
        `State the capabilities your contract requires in requiredCapabilities ${where}. The list is empty. ${fix}`,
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
