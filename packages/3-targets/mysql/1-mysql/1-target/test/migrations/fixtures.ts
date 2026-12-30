import {
  type Contract,
  coreHash,
  profileHash,
  UNBOUND_NAMESPACE_ID,
} from '@internal/contract/types';
import type { ExecuteRequestLowerer } from '@internal/family-sql/control-adapter';
import { SqlStorage } from '@internal/sql-contract/types';
import type { DdlNode } from '@internal/sql-relational-core/ast';
import { applicationDomainOf } from '@repo/test-utils';
import { mysqlTargetDescriptorMeta } from '../../src/core/descriptor-meta';
import mysqlControlTarget from '../../src/core/migrations/control-target';
import { createMysqlMigrationPlanner } from '../../src/core/migrations/planner';
import { mysqlCreateNamespace } from '../../src/core/mysql-database';
import { mysqlCodecRegistry } from '../../src/core/registry';

const codecsComponent = {
  kind: 'adapter',
  familyId: 'sql',
  targetId: 'mysql',
  id: 'mysql-codecs',
  version: '0.0.1',
  types: { codecTypes: { codecDescriptors: Array.from(mysqlCodecRegistry.values()) } },
} as never;

/** The target, and a component carrying its codecs as the MySQL adapter does. */
export const frameworkComponents = [mysqlControlTarget, codecsComponent] as const;

export const int = { dataType: 'mysql/int', codecId: 'mysql/int@1', nullable: false } as const;
export const text = {
  dataType: 'sql/varchar',
  codecId: 'sql/varchar@1',
  nullable: false,
  typeParams: { length: 191 },
} as const;

export interface TableInput {
  readonly columns: Readonly<Record<string, unknown>>;
  readonly primaryKey?: { readonly columns: readonly string[] };
  readonly uniques?: readonly unknown[];
  readonly indexes?: readonly unknown[];
  readonly foreignKeys?: readonly unknown[];
  readonly checks?: readonly unknown[];
}

/** A MySQL contract holding `tables`, with a storage hash named after `name`. */
export function contractOf(
  name: string,
  tables: Readonly<Record<string, TableInput>>,
): Contract<SqlStorage> {
  return {
    target: 'mysql',
    targetFamily: 'sql',
    profileHash: profileHash(`profile-${name}`),
    storage: new SqlStorage({
      storageHash: coreHash(name),
      namespaces: {
        [UNBOUND_NAMESPACE_ID]: mysqlCreateNamespace({
          id: UNBOUND_NAMESPACE_ID,
          entries: {
            table: Object.fromEntries(
              Object.entries(tables).map(([table, input]) => [
                table,
                { uniques: [], indexes: [], foreignKeys: [], ...input },
              ]),
            ),
          },
        } as never),
      },
    }),
    roots: {},
    domain: applicationDomainOf({ models: {} }),
    requiredCapabilities: [],
    extensions: {},
    meta: {},
  } as unknown as Contract<SqlStorage>;
}

/** A lowerer that writes each DDL node as its kind and table, and each default clause as `DEFAULT <value>`. */
export const stubLowerer: ExecuteRequestLowerer = {
  lower() {
    throw new Error('not used');
  },
  async lowerToExecuteRequest(node) {
    const ddl = node as DdlNode & { readonly table?: string };
    return { sql: `${ddl.kind} ${ddl.table ?? ''}`, params: [] };
  },
  async renderColumnDefault(column) {
    return column.default === undefined
      ? ''
      : `DEFAULT ${column.default.kind === 'literal' ? JSON.stringify(column.default.value) : column.default.expression.text}`;
  },
};

export function createMysqlPlanner(lowerer: ExecuteRequestLowerer = stubLowerer) {
  return createMysqlMigrationPlanner(lowerer, {
    targetId: mysqlTargetDescriptorMeta.targetId,
  });
}

/** The explanation that opens every refusal of a reserved table name, and its advice for a table a database may hold rows in. */
export const RESERVED_TABLES =
  "Prisma keeps its own records in the tables prisma_signatures, prisma_config, prisma_ledger, and the release candidates of Prisma 8 kept them in _prisma_marker and _prisma_ledger. A project's own table never takes one of these names, in any letter case, so that Prisma's tables are never mixed with it. This command has changed none of the project's tables.";
export const THROUGH_MIGRATION =
  'rename it through a migration planned and applied with the Prisma release the project used before, as the upgrade instructions at https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading/app say, and not by hand, which would leave the contract signature at a table that no longer exists; a database that records no contract signature for the contract space whose model maps to it may have it renamed by hand';
export function reservedTableWhyUnknown(table: string): string {
  return `${RESERVED_TABLES} If the contract a database is at maps a model to table "${table}", ${THROUGH_MIGRATION}. Otherwise, map the model to another table name in the contract, emit the contract, and run the command again; if a database has a table "${table}" that the application created itself, rename it by hand first, with RENAME TABLE \`${table}\` TO <new name>.`;
}
