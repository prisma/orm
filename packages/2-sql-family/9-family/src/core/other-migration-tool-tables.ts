import { child, isLoose } from './reported-defaults';

/** Tables another migration tool, not Prisma 8, keeps beside the application's tables: Prisma 7's ledger. */
const OTHER_MIGRATION_TOOL_TABLES: ReadonlySet<string> = new Set(['_prisma_migrations']);

/**
 * Whether `table` is another migration tool's table that `declaredTables` does not name, which introspection leaves out. Names compare exactly: Prisma 7 always creates its table in lower case, and where the database tells table names apart by letter case, a table of another casing is the user's own.
 */
export function isUndeclaredOtherMigrationToolTable(
  table: string,
  declaredTables: ReadonlySet<string>,
): boolean {
  return OTHER_MIGRATION_TOOL_TABLES.has(table) && !declaredTables.has(table);
}

/** The names of the tables `contract` declares, keyed by the id of the namespace that declares them. Empty without a contract. */
export function contractTableNamesByNamespace(
  contract: unknown,
): ReadonlyMap<string, readonly string[]> {
  const namespaces = child(child(contract, 'storage'), 'namespaces');
  if (namespaces === undefined) return new Map();
  return new Map(
    Object.entries(namespaces).map(([id, namespace]) => {
      const tables = child(child(namespace, 'entries'), 'table');
      return [id, isLoose(tables) ? Object.keys(tables) : []];
    }),
  );
}

/**
 * The names of the tables `contract` declares, in any of its namespaces. For a target whose contract has one namespace with unqualified table names, as on SQLite, MySQL and MariaDB, where a table declared anywhere in the contract is a table of the database being read. A target with several namespaces asks {@link contractTableNamesByNamespace} for the namespace it reads.
 */
export function contractTableNames(contract: unknown): ReadonlySet<string> {
  return new Set([...contractTableNamesByNamespace(contract).values()].flat());
}
