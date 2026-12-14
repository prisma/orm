import { describe, expect, it } from 'vitest';
import { contractTableNames, isUndeclaredOtherToolTable } from '../src/core/other-tool-tables';

describe('the tables another migration tool keeps beside the application', () => {
  it("are Prisma 7's _prisma_migrations while the contract declares no table of that name", () => {
    expect({
      undeclared: isUndeclaredOtherToolTable('_prisma_migrations', new Set(['user'])),
      declared: isUndeclaredOtherToolTable('_prisma_migrations', new Set(['_prisma_migrations'])),
      applicationTable: isUndeclaredOtherToolTable('user', new Set()),
    }).toEqual({ undeclared: true, declared: false, applicationTable: false });
  });
});

describe('the names of the tables a contract declares', () => {
  it('are those of every namespace', () => {
    const contract = {
      storage: {
        namespaces: {
          main: { entries: { table: { user: {}, post: {} } } },
          audit: { entries: { table: { _prisma_migrations: {} } } },
        },
      },
    };

    expect([...contractTableNames(contract)].sort()).toEqual([
      '_prisma_migrations',
      'post',
      'user',
    ]);
  });

  it('are none without a contract or storage', () => {
    expect({
      none: [...contractTableNames(undefined)],
      noStorage: [...contractTableNames({})],
      noTables: [...contractTableNames({ storage: { namespaces: { main: { entries: {} } } } })],
    }).toEqual({ none: [], noStorage: [], noTables: [] });
  });
});
