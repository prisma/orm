/** Tables another migration tool, not Prisma 8, keeps beside the application's tables: Prisma 7's ledger. */
const OTHER_TOOL_MIGRATION_TABLES: ReadonlySet<string> = new Set(['_prisma_migrations']);

/** Whether `table` is another migration tool's table that `declaredTables` does not name, which introspection leaves out. */
export function isUndeclaredOtherToolTable(
  table: string,
  declaredTables: ReadonlySet<string>,
): boolean {
  return OTHER_TOOL_MIGRATION_TABLES.has(table) && !declaredTables.has(table);
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}

/** The names of the tables `contract` declares, in any of its namespaces. */
export function contractTableNames(contract: unknown): ReadonlySet<string> {
  const storage = isRecord(contract) ? contract['storage'] : undefined;
  const namespaces = isRecord(storage) ? storage['namespaces'] : undefined;
  if (!isRecord(namespaces)) return new Set();
  const names = new Set<string>();
  for (const namespace of Object.values(namespaces)) {
    const entries = isRecord(namespace) ? namespace['entries'] : undefined;
    const tables = isRecord(entries) ? entries['table'] : undefined;
    if (isRecord(tables)) for (const name of Object.keys(tables)) names.add(name);
  }
  return names;
}
