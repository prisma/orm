import { isPrismaSpace } from '@internal/framework-components/control';
import type { SqlStorage } from '@internal/sql-contract/types';
import {
  PRISMA_OWNED_TABLE_NAMES,
  PRISMA_TABLE_NAMES,
  RELEASE_CANDIDATE_TABLE_NAMES,
} from '../prisma-tables';
import { sqliteIdentifiersCollide } from './identifier-case';

/**
 * The tables of a contract space other than `_prisma` that take a name Prisma keeps its own records in, or the release candidates of Prisma 8 kept them in. Only the `_prisma` space's contract may declare them, so Prisma's tables are never mixed with a project's own. SQLite compares table names without regard to the case of ASCII letters, and so does this.
 */
export function reservedTableUses(spaceId: string, storage: SqlStorage): readonly string[] {
  if (isPrismaSpace(spaceId)) return [];
  return Object.values(storage.namespaces)
    .flatMap((namespace) => Object.keys(namespace.entries.table ?? {}))
    .filter((table) =>
      [...PRISMA_OWNED_TABLE_NAMES].some((reserved) => sqliteIdentifiersCollide(table, reserved)),
    );
}

export function reservedTableSummary(table: string): string {
  return `Table "${table}" of this contract takes a name reserved for Prisma's own tables.`;
}

export const RESERVED_TABLE_WHY = `Prisma keeps its own records in the tables ${Object.values(PRISMA_TABLE_NAMES).join(', ')}, and the release candidates of Prisma 8 kept them in ${Object.values(RELEASE_CANDIDATE_TABLE_NAMES).join(' and ')}. A project's own table never takes one of these names, so that Prisma's tables are never mixed with it. Map the model to another table name in the contract, emit the contract, and run the command again. If the database already has a table of that name holding the project's rows, rename it to the new name first, with ALTER TABLE "<table>" RENAME TO <new name>.`;
