import type { Contract } from '@internal/contract/types';
import { type MigrationPackage, PRISMA_SPACE_ID } from '@internal/framework-components/control';
import { UNBOUND_NAMESPACE_ID } from '@internal/framework-components/ir';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { verifyMigrationHash } from '@internal/migration-tools/hash';
import { findPathWithDecision, reconstructGraph } from '@internal/migration-tools/migration-graph';
import { assertDescriptorSelfConsistency } from '@internal/migration-tools/spaces';
import { normalizeSqlStorage } from '@internal/sql-contract/normal-form';
import type { SqlStorage } from '@internal/sql-contract/types';
import { describe, expect, it } from 'vitest';
import FirstMigration from '../migrations/20261201T1200_create_prisma_tables/migration';
import ops from '../migrations/20261201T1200_create_prisma_tables/ops.json' with { type: 'json' };
import { PRISMA_TABLE_NAMES } from '../src/core/prisma-tables';
import sqliteTargetDescriptor from '../src/exports/control';

function prismaTablesSpace() {
  const space = sqliteTargetDescriptor.contractSpace;
  if (space === undefined) throw new Error('the SQLite target carries no contract space');
  return space;
}

/** Within a major version, a migration after the first may only add, and provides no invariant. */
function migrationsThatDoMoreThanAdd(migrations: readonly MigrationPackage[]): readonly string[] {
  return migrations
    .filter((pkg) => pkg.metadata.from !== null)
    .filter(
      (pkg) =>
        pkg.metadata.providedInvariants.length > 0 ||
        pkg.ops.some((op) => op.operationClass !== 'additive'),
    )
    .map((pkg) => pkg.dirName);
}

interface ContractColumn {
  readonly dataType: string;
  readonly nullable: boolean;
}

const storageTypeOf: Record<string, string> = {
  'sqlite/text': 'TEXT',
  'sqlite/integer': 'INTEGER',
  'sqlite/json': 'TEXT',
  'sqlite/datetime': 'TEXT',
};

function contractTables(): Record<string, { readonly columns: Record<string, ContractColumn> }> {
  const { storage } = prismaTablesSpace().contractJson as Contract<SqlStorage>;
  const namespace = storage.namespaces[UNBOUND_NAMESPACE_ID] as unknown as {
    readonly entries: {
      readonly table: Record<string, { readonly columns: Record<string, ContractColumn> }>;
    };
  };
  return namespace.entries.table;
}

/** A table's columns as the contract describes them; an integer primary key is a rowid, which SQLite reports as nullable. */
function contractColumns(table: string) {
  return Object.entries(contractTables()[table]?.columns ?? {})
    .map(([name, column]) => ({
      name,
      type: storageTypeOf[column.dataType] ?? column.dataType,
      notNull: table === PRISMA_TABLE_NAMES.ledger && name === 'id' ? false : !column.nullable,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function checkedColumns(operationId: string) {
  const operation = ops.find((op) => op.id === operationId);
  return (operation?.precheck ?? [])
    .map(({ params }) => {
      const [, name, type, notNull] = params ?? [];
      return { name, type, notNull: notNull === 1 };
    })
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

describe("the SQLite target's contract space for Prisma's own tables", () => {
  it('describes the tables prisma_signatures, prisma_config and prisma_ledger', () => {
    expect(Object.keys(contractTables()).sort()).toEqual([
      'prisma_config',
      'prisma_ledger',
      'prisma_signatures',
    ]);
  });

  it('points its head ref at its contract and requires no invariant', () => {
    const space = prismaTablesSpace();
    expect(space.headRef).toEqual({
      hash: (space.contractJson as Contract<SqlStorage>).storage.storageHash,
      invariants: [],
    });
  });

  it('passes the self-consistency check', () => {
    const space = prismaTablesSpace();
    expect(() =>
      assertDescriptorSelfConsistency({
        extensionId: PRISMA_SPACE_ID,
        contractJson: space.contractJson,
        headRefHash: space.headRef.hash,
        normalizeStorage: normalizeSqlStorage,
      }),
    ).not.toThrow();
  });

  it('records the hash of each migration over its contents', () => {
    const failures = prismaTablesSpace().migrations.filter((pkg) => !verifyMigrationHash(pkg).ok);
    expect(failures.map((pkg) => pkg.dirName)).toEqual([]);
  });

  it('reaches its head from an empty database', () => {
    const space = prismaTablesSpace();
    const outcome = findPathWithDecision(
      reconstructGraph(space.migrations),
      EMPTY_CONTRACT_HASH,
      space.headRef.hash,
      { required: new Set(space.headRef.invariants) },
    );
    expect(outcome.kind).toBe('ok');
  });

  it('reaches its head from the contract its first migration records, where 8.0.0-rc.27 and rc.28 left a database', () => {
    const space = prismaTablesSpace();
    const firstMigrationContract = space.migrations[0]?.metadata.to;
    if (firstMigrationContract === undefined) throw new Error('the space has no migration');
    const outcome = findPathWithDecision(
      reconstructGraph(space.migrations),
      firstMigrationContract,
      space.headRef.hash,
      { required: new Set(space.headRef.invariants) },
    );
    expect({ kind: outcome.kind, atHead: firstMigrationContract === space.headRef.hash }).toEqual({
      kind: 'ok',
      atHead: false,
    });
  });

  it('only adds, and provides no invariant, in every migration after the first', () => {
    expect(prismaTablesSpace().migrations[0]?.metadata.from).toBeNull();
    expect(migrationsThatDoMoreThanAdd(prismaTablesSpace().migrations)).toEqual([]);
  });
});

describe("the first migration of the SQLite target's _prisma space", () => {
  it('produces from its migration.ts exactly the operations in its ops.json', () => {
    const produced = JSON.parse(JSON.stringify(new FirstMigration().operations));
    expect(produced).toEqual(ops);
  });

  it("labels its operations in the planner's imperative form", () => {
    expect(ops.map((op) => op.label)).toEqual([
      'Check the columns of table "_prisma_marker"',
      'Check the columns of table "_prisma_ledger"',
      'Check that nothing but Prisma uses the tables the release candidates created',
      "Check that the tables of Prisma's names are Prisma's",
      'Check the columns of table "prisma_signatures"',
      'Check the columns of table "prisma_config"',
      'Check the columns of table "prisma_ledger"',
      'Create table "prisma_signatures"',
      'Create table "prisma_config"',
      'Create table "prisma_ledger"',
      'Move table "_prisma_marker" into "prisma_signatures" and "prisma_config"',
      'Move table "_prisma_ledger" into "prisma_ledger"',
    ]);
  });

  it.each(Object.values(PRISMA_TABLE_NAMES))(
    'checks the columns of %s that the contract describes',
    (table) => {
      expect(checkedColumns(`_prisma.check-columns.${table}`)).toEqual(contractColumns(table));
    },
  );

  it.each(Object.values(PRISMA_TABLE_NAMES))(
    'creates %s with the columns the contract describes',
    (table) => {
      const create = ops.find((op) => op.id === `_prisma.create-table.${table}`)?.execute[0]?.sql;
      const declared = [...(create ?? '').matchAll(/^ {2}"(\w+)" (\w+)(.*)$/gm)]
        .map(([, name, type, rest]) => ({
          name,
          type,
          notNull: (rest ?? '').includes('NOT NULL'),
        }))
        .sort((a, b) => String(a.name).localeCompare(String(b.name)));
      expect(declared).toEqual(contractColumns(table));
    },
  );
});
