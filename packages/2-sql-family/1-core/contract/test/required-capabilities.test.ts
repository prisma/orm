import { describe, expect, it } from 'vitest';
import {
  contractNeitherPathNorEntry,
  requiredCapabilitiesFix,
  requiredCapabilitiesFor,
} from '../src/required-capabilities';

const fix = requiredCapabilitiesFix('@prisma/orm-mysql/config', ['mysql8_4', 'mysqlDriver']);

describe('requiredCapabilitiesFix', () => {
  it('writes the line that spreads each list, and the import of the lists', () => {
    expect(fix).toEqual({
      line: 'requiredCapabilities: [...mysql8_4, ...mysqlDriver]',
      imports: "import { mysql8_4, mysqlDriver } from '@prisma/orm-mysql/config';",
    });
  });
});

describe('requiredCapabilitiesFor', () => {
  it('gives the list back when it lists capability keys', () => {
    const list = ['db.jsonAgg'] as const;
    expect(requiredCapabilitiesFor(list, 'in defineContract', fix)).toBe(list);
  });

  it.each([
    ['missing', undefined, 'The list is missing.'],
    ['empty', [], 'The list is empty.'],
  ])('refuses a %s list, showing the line to write when given one', (_, list, reason) => {
    expect(() => requiredCapabilitiesFor(list, 'in defineContract', fix)).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.ARGUMENT_INVALID',
        message: `State the capabilities your contract requires in requiredCapabilities in defineContract. ${reason} Write this in defineContract, with its import:\n\nrequiredCapabilities: [...mysql8_4, ...mysqlDriver]\n\nimport { mysql8_4, mysqlDriver } from '@prisma/orm-mysql/config';`,
      }),
    );
    expect(() => requiredCapabilitiesFor(list, 'in defineContract')).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.ARGUMENT_INVALID',
        message: `State the capabilities your contract requires in requiredCapabilities in defineContract. ${reason}`,
      }),
    );
  });

  it('refuses a value that is not a list, and an entry that is not a key, without the fix', () => {
    expect(() =>
      requiredCapabilitiesFor(
        'db.jsonAgg' as unknown as readonly string[],
        'in defineContract',
        fix,
      ),
    ).toThrow(
      expect.objectContaining({
        message:
          'requiredCapabilities in defineContract is not a list. State the capabilities your contract requires as a list of capability keys.',
      }),
    );
    expect(() =>
      requiredCapabilitiesFor([42] as unknown as readonly string[], 'in defineContract', fix),
    ).toThrow(
      expect.objectContaining({
        message:
          'requiredCapabilities in defineContract lists 42, which is not a capability key. A capability key is a string, such as `db.returning`.',
      }),
    );
  });
});

describe('contractNeitherPathNorEntry', () => {
  const entry =
    "Set contract to the path of a TypeScript contract, such as contract: './prisma/contract.ts', or to a Prisma schema's entry:\n\ncontract: { path: './prisma/contract.prisma', requiredCapabilities: [...mysql8_4, ...mysqlDriver] }\n\nimport { mysql8_4, mysqlDriver } from '@prisma/orm-mysql/config';";

  it.each([
    [undefined, 'The config names no contract.'],
    [
      { path: 3 },
      'The config\'s contract is {"path":3}, which is neither a path nor a contract entry.',
    ],
  ])('says what the config holds and what to write instead (%j)', (contract, found) => {
    expect(contractNeitherPathNorEntry(contract, fix)).toMatchObject({
      code: 'CONTRACT.ARGUMENT_INVALID',
      message: `${found} ${entry}`,
    });
  });
});
