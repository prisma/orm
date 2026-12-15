import type { Contract } from '@internal/contract/types';
import {
  type MigrationPackage,
  PRISMA_CONTRACT_SPACE_ID,
} from '@internal/framework-components/control';
import { UNBOUND_NAMESPACE_ID } from '@internal/framework-components/ir';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { findPathWithDecision, reconstructGraph } from '@internal/migration-tools/migration-graph';
import { verifyMigrationHash } from '@internal/migration-tools/migration-reading';
import { assertDescriptorSelfConsistency } from '@internal/migration-tools/spaces';
import { normalizeSqlStorage } from '@internal/sql-contract/normal-form';
import type { SqlStorage } from '@internal/sql-contract/types';
import { describe, expect, it } from 'vitest';
import FirstMigration from '../migrations/20261201T1800_create_prisma_tables/migration';
import ops from '../migrations/20261201T1800_create_prisma_tables/ops.json' with { type: 'json' };
import { PRISMA_TABLE_NAMES } from '../src/core/prisma-tables';
import mysqlTargetDescriptor from '../src/exports/control';

function prismaTablesSpace() {
  const space = mysqlTargetDescriptor.contractSpace;
  if (space === undefined) throw new Error('the MySQL target carries no contract space');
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

/** Migrations after the first that change `prisma_config` or `prisma_ledger`, found by either name anywhere in their operations. */
function migrationsThatChangeConfigOrLedger(
  migrations: readonly MigrationPackage[],
): readonly string[] {
  return migrations
    .filter((pkg) => pkg.metadata.from !== null)
    .filter((pkg) =>
      pkg.ops.some((op) => /(?<!\w)prisma_(config|ledger)(?!\w)/i.test(JSON.stringify(op))),
    )
    .map((pkg) => pkg.dirName);
}

interface ContractColumn {
  readonly dataType: string;
  readonly nullable: boolean;
}

/** The `DATA_TYPE` MySQL's `information_schema` reports for each data type of the contract. */
const reportedTypeOf: Record<string, string> = {
  'mysql/varchar': 'varchar',
  'mysql/text': 'text',
  'mysql/int': 'int',
  'mysql/bigint': 'bigint',
  'mysql/datetime': 'datetime',
  'mysql/json': 'json',
};

/** The column type `CREATE TABLE` writes for each data type of the contract, without its length or precision. */
const declaredTypeOf: Record<string, string> = { ...reportedTypeOf };

function contractTables(): Record<string, { readonly columns: Record<string, ContractColumn> }> {
  const { storage } = prismaTablesSpace().contractJson as Contract<SqlStorage>;
  const namespace = storage.namespaces[UNBOUND_NAMESPACE_ID] as unknown as {
    readonly entries: {
      readonly table: Record<string, { readonly columns: Record<string, ContractColumn> }>;
    };
  };
  return namespace.entries.table;
}

function contractColumns(table: string, typeOf: Record<string, string>) {
  return Object.entries(contractTables()[table]?.columns ?? {})
    .map(([name, column]) => ({
      name,
      type: typeOf[column.dataType] ?? column.dataType,
      notNull: !column.nullable,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The columns a check operation requires, each with the first type it accepts: MariaDB reports a `json` column as `longtext`, which the check also accepts. */
function checkedColumns(operationId: string) {
  const operation = ops.find((op) => op.id === operationId);
  return (operation?.precheck ?? [])
    .map(({ sql, params }) => {
      const [, , name, nullable] = params ?? [];
      const type = /DATA_TYPE IN \('(\w+)'/.exec(sql)?.[1];
      return { name, type, notNull: nullable === 'NO' };
    })
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

describe("the MySQL target's contract space for Prisma's own tables, which MariaDB's carries too", () => {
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
        extensionId: PRISMA_CONTRACT_SPACE_ID,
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

  it('only adds, and provides no invariant, in every migration after the first', () => {
    expect(prismaTablesSpace().migrations[0]?.metadata.from).toBeNull();
    expect(migrationsThatDoMoreThanAdd(prismaTablesSpace().migrations)).toEqual([]);
  });

  it('changes neither prisma_config nor prisma_ledger in any migration after the first, which the runner cannot yet resume', () => {
    expect(
      migrationsThatChangeConfigOrLedger(prismaTablesSpace().migrations),
      "A migration after the first changes prisma_config or prisma_ledger. A run that stops after it, before the runner writes the _prisma row, makes the next command run the first migration again, which refuses the changed table. Make the MySQL runner write the _prisma space's row after each migration of that space first: see ADR 339, section 'MySQL and MariaDB', 'No table vouches for another'.",
    ).toEqual([]);
  });

  it('finds a later migration that adds a column to prisma_config', () => {
    const [first] = prismaTablesSpace().migrations;
    if (first === undefined) throw new Error('the space has no migration');
    const later: MigrationPackage = {
      dirName: 'later',
      metadata: { ...first.metadata, from: first.metadata.to },
      ops: [
        {
          id: 'column.prisma_config.note',
          label: 'Add column note',
          operationClass: 'additive',
        },
      ],
    };
    expect(migrationsThatChangeConfigOrLedger([first, later])).toEqual(['later']);
  });
});

describe("the first migration of the MySQL target's _prisma space", () => {
  it('produces from its migration.ts exactly the operations in its ops.json', () => {
    const produced = JSON.parse(JSON.stringify(new FirstMigration().operations));
    expect(produced).toEqual(ops);
  });

  it("tells the owner of a project's own table of one of Prisma's names that the database is unchanged, and to rename it by hand only when no model maps to it", () => {
    const checks = ops.find(({ id }) => id === '_prisma.check-tables-are-prisma-tables');
    const projectTableChecks = (checks?.precheck ?? []).filter(({ description }) =>
      description.includes("is the project's own"),
    );

    expect(projectTableChecks).toHaveLength(4);
    for (const { description } of projectTableChecks) {
      expect(description).toContain('so the database is unchanged.');
      expect(description).toContain('If no model maps to the table, rename it with RENAME TABLE');
      expect(description).toContain('If a model maps to it, do not rename it by hand');
      expect(description).toContain(
        'as the upgrade instructions at https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading/app say',
      );
    }
  });

  it("labels its operations in the planner's imperative form, and moves _prisma_marker last, so a release candidate's table is there until the move has finished", () => {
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
      'Move table "_prisma_ledger" into "prisma_ledger"',
      'Move table "_prisma_marker" into "prisma_signatures" and "prisma_config"',
    ]);
  });

  it.each(Object.values(PRISMA_TABLE_NAMES))(
    'checks the columns of %s that the contract describes',
    (table) => {
      expect(checkedColumns(`_prisma.check-columns.${table}`)).toEqual(
        contractColumns(table, reportedTypeOf),
      );
    },
  );

  it.each(Object.values(PRISMA_TABLE_NAMES))(
    'creates %s with the columns the contract describes',
    (table) => {
      const create = ops.find((op) => op.id === `_prisma.create-table.${table}`)?.execute[0]?.sql;
      const declared = [...(create ?? '').matchAll(/^ {2}`(\w+)` (\w+)(.*)$/gm)]
        .map(([, name, type, rest]) => ({
          name,
          type,
          notNull: (rest ?? '').includes('NOT NULL'),
        }))
        .sort((a, b) => String(a.name).localeCompare(String(b.name)));
      expect(declared).toEqual(contractColumns(table, declaredTypeOf));
    },
  );
});
