import { describe, expect, it } from 'vitest';
import {
  contractTableNames,
  contractTableNamesByNamespace,
  contractViewNamesByNamespace,
  isUndeclaredOtherMigrationToolTable,
} from '../src/core/other-migration-tool-tables';

const contract = {
  storage: {
    namespaces: {
      main: { entries: { table: { user: {}, post: {} } } },
      audit: { entries: { table: { _prisma_migrations: {} } } },
      empty: { entries: {} },
    },
  },
};

describe('the tables another migration tool keeps beside the application', () => {
  it("are Prisma 7's _prisma_migrations while the contract declares no table of that name", () => {
    expect({
      undeclared: isUndeclaredOtherMigrationToolTable('_prisma_migrations', new Set(['user'])),
      declared: isUndeclaredOtherMigrationToolTable(
        '_prisma_migrations',
        new Set(['_prisma_migrations']),
      ),
      otherCase: isUndeclaredOtherMigrationToolTable('_Prisma_Migrations', new Set()),
      applicationTable: isUndeclaredOtherMigrationToolTable('user', new Set()),
    }).toEqual({ undeclared: true, declared: false, otherCase: false, applicationTable: false });
  });
});

describe('the names of the tables a contract declares', () => {
  it('are kept by namespace', () => {
    expect(Object.fromEntries(contractTableNamesByNamespace(contract))).toEqual({
      main: ['user', 'post'],
      audit: ['_prisma_migrations'],
      empty: [],
    });
  });

  it('are those of every namespace together', () => {
    expect([...contractTableNames(contract)].sort()).toEqual([
      '_prisma_migrations',
      'post',
      'user',
    ]);
  });

  it('are none without a contract or storage', () => {
    expect({
      none: [...contractTableNamesByNamespace(undefined)],
      noStorage: [...contractTableNamesByNamespace({})],
      noNamespaces: [...contractTableNames({ storage: {} })],
    }).toEqual({ none: [], noStorage: [], noNamespaces: [] });
  });
});

describe('the names of the views a contract declares', () => {
  it('are kept by namespace, apart from the tables', () => {
    const declared = {
      storage: {
        namespaces: {
          main: { entries: { table: { user: {} }, view: { totals: {} } } },
          empty: { entries: {} },
        },
      },
    };
    expect(Object.fromEntries(contractViewNamesByNamespace(declared))).toEqual({
      main: ['totals'],
      empty: [],
    });
  });
});
