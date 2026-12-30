import { describe, expect, it } from 'vitest';
import {
  requiredCapabilitiesBesideSchemaFor,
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

  it('shows the fix where the fix says it goes, when it names a place', () => {
    const entry = {
      line: "contract: prisma7Schema('s.prisma', { requiredCapabilities: [...postgres18] })",
      imports: "import { postgres18 } from '@prisma/orm-postgres/config';",
      writeIn: 'as the contract entry in the config',
    };

    expect(() =>
      requiredCapabilitiesFor(undefined, "in the options of prisma7Schema('s.prisma')", entry),
    ).toThrow(
      expect.objectContaining({
        message: `State the capabilities your contract requires in requiredCapabilities in the options of prisma7Schema('s.prisma'). The list is missing. Write this as the contract entry in the config, with its import:\n\n${entry.line}\n\n${entry.imports}`,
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

describe('requiredCapabilitiesBesideSchemaFor', () => {
  const path = './prisma/contract.prisma';
  const where = "beside the contract path './prisma/contract.prisma' in the config";

  it('refuses an empty list with the capabilities block to add in its place', () => {
    expect(() =>
      requiredCapabilitiesBesideSchemaFor([], path, ['mysql8_4', 'mysqlDriver']),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.ARGUMENT_INVALID',
        message: `State the capabilities your contract requires in requiredCapabilities ${where}. The list is empty. List them in a capabilities block in your schema instead: delete requiredCapabilities ${where}, and add this to your schema:\n\ncapabilities {\n  +mysql8_4\n  +mysqlDriver\n}`,
      }),
    );
  });

  it('returns a list, and refuses one that is not a list as requiredCapabilitiesFor does', () => {
    expect(requiredCapabilitiesBesideSchemaFor(['db.returning'], path, [])).toEqual([
      'db.returning',
    ]);
    expect(() => requiredCapabilitiesBesideSchemaFor({} as never, path, [])).toThrow(
      `requiredCapabilities ${where} is not a list.`,
    );
  });
});
