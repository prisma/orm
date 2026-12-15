import { isPrismaContractSpace } from '@internal/framework-components/control';
import type { SqlStorage } from '@internal/sql-contract/types';
import { APP_UPGRADE_GUIDES_URL } from '@internal/utils/upgrade-guides';
import {
  PRISMA_TABLE_NAMES,
  RELEASE_CANDIDATE_TABLE_NAMES,
  RESERVED_TABLE_NAMES,
} from '../prisma-tables';
import { sqliteIdentifiersCollide } from './identifier-case';

/**
 * The tables of a contract space other than `_prisma` that take a name Prisma keeps its own records in, or the release candidates of Prisma 8 kept them in. Only the `_prisma` space's contract may declare them, so Prisma's tables are never mixed with a project's own. SQLite compares table names without regard to the case of ASCII letters, and so does this.
 */
export function reservedTableUses(spaceId: string, storage: SqlStorage): readonly string[] {
  if (isPrismaContractSpace(spaceId)) return [];
  return Object.values(storage.namespaces)
    .flatMap((namespace) => Object.keys(namespace.entries.table ?? {}))
    .filter((table) =>
      [...RESERVED_TABLE_NAMES].some((reserved) => sqliteIdentifiersCollide(table, reserved)),
    );
}

/** Whether `from`, the contract a plan starts from, maps a model of `spaceId` to `table`, as SQLite compares names; `undefined` when the plan has no such contract. */
export function reservedTableMappedBy(
  spaceId: string,
  table: string,
  from: { readonly storage: SqlStorage } | null,
): boolean | undefined {
  if (from === null) return undefined;
  return reservedTableUses(spaceId, from.storage).some((mapped) =>
    sqliteIdentifiersCollide(mapped, table),
  );
}

export function reservedTableSummary(table: string): string {
  return `Table "${table}" of this contract takes a name reserved for Prisma's own tables.`;
}

/**
 * Why a contract may not map a model to the table `name`, and what to do instead. `mappedBefore` says whether the contract the plan starts from already maps a model to it, so a database may hold the project's rows there; `undefined` when that is not known.
 */
export function reservedTableWhy(name: string, mappedBefore: boolean | undefined): string {
  const reserved = `Prisma keeps its own records in the tables ${Object.values(PRISMA_TABLE_NAMES).join(', ')}, and the release candidates of Prisma 8 kept them in ${Object.values(RELEASE_CANDIDATE_TABLE_NAMES).join(' and ')}. A project's own table never takes one of these names, so that Prisma's tables are never mixed with it. This command has changed none of the project's tables.`;
  const throughMigration = `rename it through a migration planned and applied with the Prisma release the project used before, as the upgrade instructions at ${APP_UPGRADE_GUIDES_URL} say, and not by hand, which would leave the contract signature at a table that no longer exists; a database that records no contract signature for the contract space whose model maps to it may have it renamed by hand`;
  const byHand = `rename it by hand first, with ALTER TABLE "${name}" RENAME TO <new name>`;
  const remap =
    'map the model to another table name in the contract, emit the contract, and run the command again';
  if (mappedBefore === true) {
    return `${reserved} The contract the plan starts from already maps a model to table "${name}", so a database may hold the project's rows there: ${throughMigration}.`;
  }
  if (mappedBefore === false) {
    return `${reserved} The contract the plan starts from maps no model to table "${name}", so ${remap}. If a database has a table "${name}" that the application created itself, ${byHand}.`;
  }
  return `${reserved} If the contract a database is at maps a model to table "${name}", ${throughMigration}. Otherwise, ${remap}; if a database has a table "${name}" that the application created itself, ${byHand}.`;
}
