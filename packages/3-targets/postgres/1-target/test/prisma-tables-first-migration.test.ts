import { describe, expect, it } from 'vitest';
import FirstMigration from '../migrations/20261126T1200_create_prisma_tables/migration';
import metadata from '../migrations/20261126T1200_create_prisma_tables/migration.json' with {
  type: 'json',
};
import ops from '../migrations/20261126T1200_create_prisma_tables/ops.json' with { type: 'json' };
import endContract from '../migrations/snapshots/ffe352b12b9e36e3acb15e011720fa8789fbab43f10f618cbe23881ad9e672d3/contract.json' with {
  type: 'json',
};
import {
  type SchemaHoldsOnly,
  unexpectedSchemaObjectsParams,
} from '../src/core/migrations/schema-contents';
import {
  type TableHoldsOnlyColumns,
  unexpectedColumnsParams,
} from '../src/core/migrations/table-columns';

interface ContractColumn {
  readonly dataType: string;
  readonly nullable: boolean;
  readonly many?: unknown;
}

const tableNames = ['signatures', 'config', 'ledger', 'contract'] as const;

/** What the release candidates of Prisma 8 created as `prisma_contract.marker`, which the first migration moves into `signatures` and `config`. */
const releaseCandidateMarkerColumns = [
  { name: 'app_tag', type: 'text', notNull: false },
  { name: 'canonical_version', type: 'integer', notNull: false },
  { name: 'contract_json', type: 'jsonb', notNull: false },
  { name: 'core_hash', type: 'text', notNull: true },
  { name: 'invariants', type: 'text[]', notNull: true },
  { name: 'meta', type: 'jsonb', notNull: true },
  { name: 'profile_hash', type: 'text', notNull: true },
  { name: 'space', type: 'text', notNull: true },
  { name: 'updated_at', type: 'timestamp with time zone', notNull: true },
];

const endTables = (
  endContract.storage.namespaces as unknown as Record<
    string,
    {
      readonly entries: {
        readonly table: Record<string, { columns: Record<string, ContractColumn> }>;
      };
    }
  >
)['prisma']?.entries.table;

const formatTypeOf: Record<string, string> = {
  'pg/text': 'text',
  'pg/jsonb': 'jsonb',
  'pg/int4': 'integer',
  'pg/int8': 'bigint',
  'pg/bool': 'boolean',
  'pg/timestamptz': 'timestamp with time zone',
};

function endContractColumns(table: string) {
  return Object.entries(endTables?.[table]?.columns ?? {})
    .map(([name, column]) => ({
      name,
      type: `${formatTypeOf[column.dataType] ?? column.dataType}${column.many === undefined ? '' : '[]'}`,
      notNull: !column.nullable,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function checkedColumns(operationId: string) {
  const operation = ops.find((op) => op.id === operationId) as
    | { readonly precheck: readonly { readonly params: readonly unknown[] }[] }
    | undefined;
  return (operation?.precheck ?? [])
    .map(({ params: [, , name, type, notNull] }) => ({ name, type, notNull }))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

describe("the first migration of the Postgres target's _prisma space", () => {
  it('produces from its migration.ts exactly the operations in its ops.json', () => {
    const produced = JSON.parse(JSON.stringify(new FirstMigration().operations));
    expect(produced).toEqual(ops);
  });

  it("labels its operations in the planner's imperative form", () => {
    expect(ops.map((op) => op.label)).toEqual([
      'Check the columns of table "prisma_contract"."marker"',
      'Check the columns of table "prisma_contract"."ledger"',
      'Check the columns of table "prisma_contract"."contract"',
      'Check that schema "prisma" holds only Prisma\'s own tables',
      'Rename schema "prisma_contract" to "prisma"',
      'Create schema "prisma"',
      'Create table "prisma"."signatures"',
      'Create table "prisma"."config"',
      'Create table "prisma"."ledger"',
      'Create table "prisma"."contract"',
      'Check the columns of table "prisma"."marker"',
      'Check the columns of table "prisma"."signatures"',
      'Check the columns of table "prisma"."config"',
      'Check the columns of table "prisma"."ledger"',
      'Check the columns of table "prisma"."contract"',
      'Move table "prisma"."marker" into "prisma"."signatures" and "prisma"."config"',
    ]);
  });

  it('gives, where the role may not act as the owner of the old schema or a table in it, the statements that make the migrating role own the schema and every table', () => {
    const rename = ops.find((op) => op.id === '_prisma.rename-release-candidate-schema');
    const ownership = (rename?.precheck ?? [])
      .map((check) => check.description)
      .filter(
        (description) =>
          description.includes('owns schema "prisma_contract"') ||
          description.includes('owns table'),
      );
    const statements = [
      'ALTER SCHEMA "prisma_contract" OWNER TO <migrating role>',
      'ALTER TABLE "prisma_contract"."marker" OWNER TO <migrating role>',
      'ALTER TABLE "prisma_contract"."ledger" OWNER TO <migrating role>',
      'ALTER TABLE "prisma_contract"."contract" OWNER TO <migrating role>',
    ];
    expect({
      checks: ownership.length,
      missing: ownership.flatMap((description) =>
        statements.filter((statement) => !description.includes(statement)),
      ),
    }).toEqual({ checks: 4, missing: [] });
  });

  it('says why it needs the owner of each table, and finds only the owners of tables', () => {
    const rename = ops.find((op) => op.id === '_prisma.rename-release-candidate-schema');
    const descriptions = (rename?.precheck ?? []).map((check) => check.description);
    const reasonFor = (table: string) =>
      descriptions
        .filter((description) => description.includes(`owns table "prisma_contract"."${table}"`))
        .map((description) => description.slice(0, description.indexOf(' Give the schema')));
    const later = (table: string) =>
      `The role that runs this command must have the privileges of the role that owns table "prisma_contract"."${table}", because a later migration of Prisma's own tables may add a column to it, and that needs those privileges.`;
    expect({
      marker: reasonFor('marker'),
      ledger: reasonFor('ledger'),
      contract: reasonFor('contract'),
      ownerQuery: descriptions.some((description) =>
        description.includes(
          "SELECT relname, relowner::regrole FROM pg_class WHERE relnamespace = to_regnamespace('prisma_contract') AND relkind = 'r'",
        ),
      ),
    }).toEqual({
      marker: [
        'The role that runs this command must have the privileges of the role that owns table "prisma_contract"."marker", because this migration drops it once its rows are moved into "prisma"."signatures" and "prisma"."config", and dropping a table needs those privileges.',
      ],
      ledger: [later('ledger')],
      contract: [later('contract')],
      ownerQuery: true,
    });
  });

  it('locks marker against changes to its row-level security, then checks it again, before it copies and drops it', () => {
    const move = ops.find((op) => op.id === '_prisma.move-marker');
    const statements = (move?.execute ?? []).map((step) => step.sql.split('\n')[0]);
    const recheck = move?.execute[1]?.sql ?? '';
    expect({
      statements,
      recheckRaises: recheck.includes('RAISE EXCEPTION'),
      recheckNamesTheTable: recheck.includes(
        "WHERE n.nspname = 'prisma' AND c.relname = 'marker' AND c.relrowsecurity",
      ),
    }).toEqual({
      statements: [
        'LOCK TABLE "prisma"."marker" IN SHARE MODE',
        'DO $$',
        'INSERT INTO "prisma"."signatures" ("space", "core_hash", "profile_hash", "invariants", "signed_at")',
        'INSERT INTO "prisma"."config" ("policies")',
        'DROP TABLE "prisma"."marker"',
      ],
      recheckRaises: true,
      recheckNamesTheTable: true,
    });
  });

  interface HoldsOnlyCheck {
    readonly description: string;
    readonly params: readonly unknown[];
    readonly meta?: { readonly schemaHoldsOnly?: SchemaHoldsOnly };
  }

  function holdsOnlyCheck(operationId: string, schema: string): HoldsOnlyCheck | undefined {
    const operation = ops.find((op) => op.id === operationId) as
      | { readonly precheck: readonly HoldsOnlyCheck[] }
      | undefined;
    return operation?.precheck.find((step) => step.meta?.schemaHoldsOnly?.schema === schema);
  }

  function columnsByTable(check: HoldsOnlyCheck | undefined) {
    return Object.fromEntries(
      (check?.meta?.schemaHoldsOnly?.tables ?? []).map((table) => [
        table.name,
        table.columns === undefined
          ? 'any form'
          : [...table.columns].sort((a, b) => a.name.localeCompare(b.name)),
      ]),
    );
  }

  it("accepts in schema prisma only its own tables, each with exactly the columns its end contract describes, and the release candidates' marker, and names the others from data its meta holds", () => {
    const check = holdsOnlyCheck('_prisma.check-schema-holds-only-prisma-tables', 'prisma');
    const holdsOnly = check?.meta?.schemaHoldsOnly;
    expect({
      columns: columnsByTable(check),
      listsWithTheCheckParams:
        holdsOnly === undefined ? undefined : unexpectedSchemaObjectsParams(holdsOnly),
    }).toEqual({
      columns: {
        ...Object.fromEntries(tableNames.map((table) => [table, endContractColumns(table)])),
        marker: releaseCandidateMarkerColumns,
      },
      listsWithTheCheckParams: check?.params,
    });
  });

  it("accepts in schema prisma_contract only the release candidates' tables, in any form, before it renames it", () => {
    const check = holdsOnlyCheck('_prisma.rename-release-candidate-schema', 'prisma_contract');
    const holdsOnly = check?.meta?.schemaHoldsOnly;
    expect({
      columns: columnsByTable(check),
      listsWithTheCheckParams:
        holdsOnly === undefined ? undefined : unexpectedSchemaObjectsParams(holdsOnly),
    }).toEqual({
      columns: { marker: 'any form', ledger: 'any form', contract: 'any form' },
      listsWithTheCheckParams: check?.params,
    });
  });

  it("refuses, before it renames prisma_contract, a column a project added to the release candidates' marker, which it drops, and names the column from data its meta holds", () => {
    const rename = ops.find((op) => op.id === '_prisma.rename-release-candidate-schema') as
      | {
          readonly precheck: readonly {
            readonly params: readonly unknown[];
            readonly meta?: { readonly tableHoldsOnlyColumns?: TableHoldsOnlyColumns };
          }[];
        }
      | undefined;
    const check = rename?.precheck.find((step) => step.meta?.tableHoldsOnlyColumns !== undefined);
    const columnsOnly = check?.meta?.tableHoldsOnlyColumns;
    expect({
      table: columnsOnly && { schema: columnsOnly.schema, table: columnsOnly.table },
      columns: [...(columnsOnly?.columns ?? [])].sort(),
      listsWithTheCheckParams:
        columnsOnly === undefined ? undefined : unexpectedColumnsParams(columnsOnly),
    }).toEqual({
      table: { schema: 'prisma_contract', table: 'marker' },
      columns: releaseCandidateMarkerColumns.map(({ name }) => name),
      listsWithTheCheckParams: check?.params,
    });
  });

  it('ends at the contract its snapshot holds', () => {
    expect(endContract.storage.storageHash).toBe(metadata.to);
  });

  it('describes the same tables in its end contract', () => {
    expect(Object.keys(endTables ?? {}).sort()).toEqual([...tableNames].sort());
  });

  it.each(tableNames)(
    'checks the columns of %s exactly as its end contract describes them',
    (table) => {
      expect(checkedColumns(`_prisma.check-columns.${table}`)).toEqual(endContractColumns(table));
    },
  );

  it.each(['ledger', 'contract'] as const)(
    "checks the columns of the release candidates' %s exactly as its end contract describes them",
    (table) => {
      expect(checkedColumns(`_prisma.check-release-candidate-columns.${table}`)).toEqual(
        endContractColumns(table),
      );
    },
  );

  it("checks the release candidates' marker in both schemas, before it moves its rows", () => {
    expect({
      releaseCandidate: checkedColumns('_prisma.check-release-candidate-columns.marker'),
      current: checkedColumns('_prisma.check-columns.marker'),
    }).toEqual({
      releaseCandidate: releaseCandidateMarkerColumns,
      current: releaseCandidateMarkerColumns,
    });
  });
});
