import type { ReportedSqlType } from '@internal/sql-schema-ir/types';

/** The catalog facts of a column's element type: `format_type`, `pg_type.typtype`, `pg_namespace.nspname`, `pg_type.typname`. */
export interface CatalogElementType {
  readonly text: string;
  readonly typtype: string;
  readonly schema: string;
  readonly name: string;
  /** The schema as Postgres prints it: `quote_ident(pg_namespace.nspname)`. */
  readonly quotedSchema: string;
  /** Whether the name could mean another type: a base type in any schema, or a type of another kind on the search path. The row type of a table does not count. */
  readonly nameIsShared: boolean;
}

const KIND_OF_TYPTYPE: Readonly<Record<string, string>> = {
  e: 'enum',
  d: 'domain',
  c: 'composite',
  r: 'range',
  m: 'multirange',
};

/**
 * The column's element type as Postgres reports it. A base type outside `pg_catalog` loses the
 * schema `format_type` prints when that schema is off the search path, so a type an extension
 * installs in another schema, as Supabase installs `vector`, reads as it does in `public`. It keeps
 * the schema when another type has its name, as ParadeDB's `pdb.vector` beside pgvector's `vector`.
 */
export function reportedSqlType(element: CatalogElementType): ReportedSqlType {
  const kind = KIND_OF_TYPTYPE[element.typtype];
  const prefix = `${element.quotedSchema}.`;
  const unqualified = element.text.startsWith(prefix)
    ? element.text.slice(prefix.length)
    : element.text;
  const { schema, name } = element;
  if (schema === 'pg_catalog') return { text: element.text, kind, schema, name };
  return {
    text: kind === undefined && !element.nameIsShared ? unqualified : element.text,
    qualifiedText: `${prefix}${unqualified}`,
    kind,
    schema,
    name,
  };
}
