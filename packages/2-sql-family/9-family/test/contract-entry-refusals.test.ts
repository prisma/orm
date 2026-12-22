import { describe, expect, it } from 'vitest';
import {
  contractNeitherPathNorEntry,
  isOtherTypescriptExtension,
} from '../src/core/contract-entry-refusals';

const lists = ['mysql8_4', 'mysqlDriver'];

describe('contractNeitherPathNorEntry', () => {
  const entry =
    "Set contract to the path of a TypeScript contract, such as contract: './prisma/contract.ts', or of a Prisma schema, such as contract: './prisma/contract.prisma', whose capabilities block lists the capabilities the contract requires:\n\ncapabilities {\n  +mysql8_4\n  +mysqlDriver\n}";

  it.each([
    [undefined, 'The config names no contract.'],
    [
      { path: 3 },
      'The config\'s contract is {"path":3}, which is neither a path nor a contract entry.',
    ],
  ])('says what the config holds and what to write instead (%j)', (contract, found) => {
    expect(contractNeitherPathNorEntry(contract, lists)).toMatchObject({
      code: 'CONTRACT.ARGUMENT_INVALID',
      message: `${found} ${entry}`,
    });
  });
});

describe('isOtherTypescriptExtension', () => {
  it('holds for the TypeScript extensions other than .ts', () => {
    expect(['.mts', '.cts', '.tsx', '.ts', '.prisma'].map(isOtherTypescriptExtension)).toEqual([
      true,
      true,
      true,
      false,
      false,
    ]);
  });
});
