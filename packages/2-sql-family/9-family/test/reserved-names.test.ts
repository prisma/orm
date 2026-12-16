import { coreHash, UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { APP_SPACE_ID, PRISMA_CONTRACT_SPACE_ID } from '@internal/framework-components/control';
import { SqlStorage } from '@internal/sql-contract/types';
import { APP_UPGRADE_GUIDES_URL } from '@internal/utils/upgrade-guides';
import { describe, expect, it } from 'vitest';
import { createTestSqlNamespace } from '../../1-core/contract/test/test-support';
import { createMigrationPlan } from '../src/core/migrations/plan-helpers';
import {
  ensureNoSpaceDeclaresReservedName,
  type PrismaReservedNames,
  prismaReservedTables,
  reservedNameConflicts,
} from '../src/core/migrations/reserved-names';
import type { SqlMigrationRunnerExecuteOptions } from '../src/core/migrations/types';

const reservedTables = prismaReservedTables({
  prismaTables: ['prisma_signatures', 'prisma_config'],
  releaseCandidateTables: ['_prisma_marker'],
  sameName: (left, right) => left.toLowerCase() === right.toLowerCase(),
  renameStatement: (name) => `RENAME "${name}" TO <new name>`,
  saysAnyLetterCase: true,
});

function storageWith(tables: readonly string[]): SqlStorage {
  return new SqlStorage({
    storageHash: coreHash('c'.repeat(64)),
    namespaces: {
      [UNBOUND_NAMESPACE_ID]: createTestSqlNamespace({
        id: UNBOUND_NAMESPACE_ID,
        entries: {
          table: Object.fromEntries(
            tables.map((table) => [
              table,
              { columns: {}, uniques: [], indexes: [], foreignKeys: [] },
            ]),
          ),
        },
      }),
    },
  });
}

const reserved = `Prisma keeps its own records in the tables prisma_signatures, prisma_config, and the release candidates of Prisma 8 kept them in _prisma_marker. A project's own table never takes one of these names, in any letter case, so that Prisma's tables are never mixed with it. This command has changed none of the project's tables.`;
const throughMigration = `rename it through a migration planned and applied with the Prisma release the project used before, as the upgrade instructions at ${APP_UPGRADE_GUIDES_URL} say, and not by hand, which would leave the contract signature at a table that no longer exists; a database that records no contract signature for the contract space whose model maps to it may have it renamed by hand`;

describe('reserved names of a target that keeps Prisma tables in the schema', () => {
  it('refuses each table of the contract that takes a reserved name, as the target compares names', () => {
    expect(
      reservedNameConflicts(
        APP_SPACE_ID,
        storageWith(['User', 'Prisma_Config', '_prisma_marker']),
        null,
        reservedTables,
      ).map(({ summary, location }) => ({ summary, location })),
    ).toEqual([
      {
        summary:
          'Table "Prisma_Config" of this contract takes a name reserved for Prisma\'s own tables.',
        location: { entityKind: 'table', entityName: 'Prisma_Config' },
      },
      {
        summary:
          'Table "_prisma_marker" of this contract takes a name reserved for Prisma\'s own tables.',
        location: { entityKind: 'table', entityName: '_prisma_marker' },
      },
    ]);
  });

  it("lets the _prisma space's contract declare them", () => {
    expect(
      reservedNameConflicts(
        PRISMA_CONTRACT_SPACE_ID,
        storageWith(['prisma_config']),
        null,
        reservedTables,
      ),
    ).toEqual([]);
  });

  it('says to rename through a migration when the contract the plan starts from maps a model to the table', () => {
    const [conflict] = reservedNameConflicts(
      APP_SPACE_ID,
      storageWith(['prisma_config']),
      { storage: storageWith(['PRISMA_CONFIG']) },
      reservedTables,
    );

    expect(conflict?.why).toBe(
      `${reserved} The contract the plan starts from already maps a model to table "prisma_config", so a database may hold the project's rows there: ${throughMigration}.`,
    );
  });

  it('says to map the model elsewhere when the contract the plan starts from does not', () => {
    const [conflict] = reservedNameConflicts(
      APP_SPACE_ID,
      storageWith(['prisma_config']),
      { storage: storageWith(['User']) },
      reservedTables,
    );

    expect(conflict?.why).toBe(
      `${reserved} The contract the plan starts from maps no model to table "prisma_config", so map the model to another table name in the contract, emit the contract, and run the command again. If a database has a table "prisma_config" that the application created itself, rename it by hand first, with RENAME "prisma_config" TO <new name>.`,
    );
  });
});

describe('ensureNoSpaceDeclaresReservedName', () => {
  function spaceOptions(
    spaceId: string,
    tables: readonly string[],
  ): SqlMigrationRunnerExecuteOptions<unknown> {
    const destination = { storageHash: 'c'.repeat(64) };
    return {
      plan: createMigrationPlan({
        targetId: 'postgres',
        spaceId,
        destination,
        operations: [],
        providedInvariants: [],
      }),
      destinationContract: { storage: storageWith(tables) },
    } as unknown as SqlMigrationRunnerExecuteOptions<unknown>;
  }

  it('refuses, naming the space, the first space whose destination contract takes a reserved name', () => {
    expect(() =>
      ensureNoSpaceDeclaresReservedName(
        [
          spaceOptions(PRISMA_CONTRACT_SPACE_ID, ['prisma_config']),
          spaceOptions('audit', ['prisma_signatures']),
        ],
        reservedTables,
      ),
    ).toThrow(
      expect.objectContaining({
        code: 'MIGRATION.CONTRACT_SPACE_VIOLATION',
        message:
          'Table "prisma_signatures" of this contract takes a name reserved for Prisma\'s own tables.',
        meta: { space: 'audit', table: 'prisma_signatures' },
      }),
    );
  });

  it("passes a target's own reserved names through", () => {
    const schemas: PrismaReservedNames = {
      usesIn: () => [
        {
          summary: 'Namespace "prisma" is reserved.',
          why: 'Pick another schema.',
          location: { namespaceId: 'prisma' },
          meta: { namespaceId: 'prisma', schema: 'prisma' },
        },
      ],
    };

    expect(() =>
      ensureNoSpaceDeclaresReservedName([spaceOptions(APP_SPACE_ID, [])], schemas),
    ).toThrow(
      expect.objectContaining({
        message: 'Namespace "prisma" is reserved.',
        why: 'Pick another schema.',
        meta: { space: APP_SPACE_ID, namespaceId: 'prisma', schema: 'prisma' },
      }),
    );
  });
});
