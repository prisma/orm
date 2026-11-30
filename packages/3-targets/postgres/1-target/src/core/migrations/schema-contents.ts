import type { SqlMigrationPlanOperationStep } from '@internal/family-sql/control';
import type { BlockingObject } from '@internal/framework-components/control';
import { type } from 'arktype';

/** What a step's `meta.schemaContents` holds in an `ops.json`. */
export const SchemaContentsJson = type({ '+': 'reject', schema: 'string' });

const SchemaContentsMeta = type({ schemaContents: SchemaContentsJson });

/** The meta of a step that fails while a schema still holds objects; the runner then names them. */
export function schemaContentsMeta(schema: string): {
  readonly schemaContents: { readonly schema: string };
} {
  return { schemaContents: { schema } };
}

export function schemaContentsOf(step: SqlMigrationPlanOperationStep): string | undefined {
  const meta = SchemaContentsMeta(step.meta ?? {});
  return meta instanceof type.errors ? undefined : meta.schemaContents.schema;
}

export const SCHEMA_OBJECTS_SQL = `SELECT kind, name FROM (
  SELECT CASE c.relkind
      WHEN 'v' THEN 'view'
      WHEN 'm' THEN 'materialized view'
      WHEN 'S' THEN 'sequence'
      WHEN 'f' THEN 'foreign table'
      WHEN 'c' THEN 'type'
      ELSE 'table'
    END AS kind, c.relname::text AS name
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = $1 AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f', 'c')
  UNION ALL
  SELECT 'type', t.typname::text
  FROM pg_catalog.pg_type t JOIN pg_catalog.pg_namespace n ON n.oid = t.typnamespace
  WHERE n.nspname = $1 AND t.typrelid = 0 AND t.typelem = 0
  UNION ALL
  SELECT 'function', p.proname::text
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = $1
) AS objects ORDER BY name, kind`;

const NAMED_OBJECTS = 10;

export function listed(items: readonly string[]): string {
  if (items.length === 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

function namedObjects(objects: readonly BlockingObject[]): string {
  const named = objects.slice(0, NAMED_OBJECTS).map(({ kind, name }) => `${kind} ${name}`);
  const more = objects.length - named.length;
  return listed(more > 0 ? [...named, `${more} more`] : named);
}

const UNQUOTED_IDENTIFIER = /^[a-z_][a-z0-9_$]*$/;

/** An identifier as Postgres writes it in its messages: quoted only where it must be. */
function identifierText(identifier: string): string {
  return UNQUOTED_IDENTIFIER.test(identifier)
    ? identifier
    : `"${identifier.replaceAll('"', '""')}"`;
}

/**
 * The objects a schema query found, each named with its schema as Postgres names objects in its
 * messages, such as a view that depends on a table: the form a blocked drop reports everywhere.
 */
export function schemaBlockingObjects(
  schema: string,
  objects: readonly BlockingObject[],
): readonly BlockingObject[] {
  return objects.map(({ kind, name }) => ({
    kind,
    name: `${identifierText(schema)}.${identifierText(name)}`,
  }));
}

/** What a runner failure says of the objects that keep a schema from being dropped. */
export function schemaObjectsSummary(schema: string, objects: readonly BlockingObject[]): string {
  return `Schema "${schema}" still holds ${namedObjects(objects)}, so it cannot be dropped.`;
}

const ExpectedColumnJson = type({
  '+': 'reject',
  name: 'string',
  type: 'string',
  notNull: 'boolean',
});

const ExpectedTableJson = type({
  '+': 'reject',
  name: 'string',
  'columns?': ExpectedColumnJson.array(),
});

/** What a step's `meta.schemaHoldsOnly` holds in an `ops.json`: a schema, and the tables it may hold, each with exactly its columns, as `format_type` writes their types, or in any form when it lists no columns. */
export const SchemaHoldsOnlyJson = type({
  '+': 'reject',
  schema: 'string',
  tables: ExpectedTableJson.array(),
});

export type SchemaHoldsOnly = typeof SchemaHoldsOnlyJson.infer;

const SchemaHoldsOnlyMeta = type({ schemaHoldsOnly: SchemaHoldsOnlyJson });

/** The schema a step checks holds only certain tables, from its meta; when the check fails, the runner names the other objects in it. */
export function schemaHoldsOnlyOf(
  step: SqlMigrationPlanOperationStep,
): SchemaHoldsOnly | undefined {
  const meta = SchemaHoldsOnlyMeta(step.meta ?? {});
  return meta instanceof type.errors ? undefined : meta.schemaHoldsOnly;
}

/** The parameters of {@link UNEXPECTED_SCHEMA_OBJECTS_SQL} for what a step's meta says the schema may hold. */
export function unexpectedSchemaObjectsParams(holdsOnly: SchemaHoldsOnly): readonly string[] {
  return [
    holdsOnly.schema,
    JSON.stringify(
      holdsOnly.tables.flatMap((table) =>
        table.columns === undefined
          ? [{ table: table.name }]
          : table.columns.map((column) => ({
              table: table.name,
              column: column.name,
              type: column.type,
              notNull: column.notNull,
            })),
      ),
    ),
  ];
}

/**
 * The objects in schema `$1` other than the tables `$2` lists, each with exactly its columns, or in any form where `$2` gives it no column, as the kind and the schema-qualified name PostgreSQL's `pg_identify_object` gives them. It lists what depends on the schema, as the check that a schema is empty does, so it finds every kind of object. A sequence a table in the schema owns, such as the one behind a `bigserial` column, belongs to that table and is not listed, nor are indexes and constraints. Reads only the catalogues, so the role's privileges hide nothing.
 */
export const UNEXPECTED_SCHEMA_OBJECTS_SQL = `WITH "expected" AS (
  SELECT * FROM jsonb_to_recordset($2::jsonb) AS e("table" text, "column" text, "type" text, "notNull" boolean)
), "own" AS (
  SELECT c.oid FROM pg_catalog.pg_class c
  WHERE c.relnamespace = to_regnamespace($1) AND c.relkind = 'r'
    AND c.relname::text IN (SELECT "table" FROM "expected")
    AND (EXISTS (SELECT 1 FROM "expected" WHERE "table" = c.relname::text AND "column" IS NULL) OR NOT EXISTS (
      (SELECT a.attname::text, format_type(a.atttypid, a.atttypmod), a.attnotnull
       FROM pg_catalog.pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
       EXCEPT
       SELECT "column", "type", "notNull" FROM "expected" WHERE "table" = c.relname::text)
      UNION ALL
      (SELECT "column", "type", "notNull" FROM "expected" WHERE "table" = c.relname::text
       EXCEPT
       SELECT a.attname::text, format_type(a.atttypid, a.atttypmod), a.attnotnull
       FROM pg_catalog.pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped)
    ))
), "owned sequence" AS (
  SELECT d.objid AS oid FROM pg_catalog.pg_depend d JOIN pg_catalog.pg_class t ON d.refobjid = t.oid
  WHERE d.classid = 'pg_catalog.pg_class'::regclass AND d.refclassid = 'pg_catalog.pg_class'::regclass
    AND d.deptype IN ('a', 'i') AND t.relnamespace = to_regnamespace($1)
)
SELECT o.type AS "kind", o.identity AS "name"
FROM pg_catalog.pg_depend d
CROSS JOIN LATERAL pg_catalog.pg_identify_object(d.classid, d.objid, d.objsubid) o
WHERE d.refclassid = 'pg_catalog.pg_namespace'::regclass AND d.refobjid = to_regnamespace($1) AND d.deptype = 'n'
  AND NOT (d.classid = 'pg_catalog.pg_class'::regclass
    AND d.objid IN (SELECT oid FROM "own" UNION ALL SELECT oid FROM "owned sequence"))
ORDER BY 1, 2`;

/** What a runner failure says of the objects in a schema that Prisma did not create there. */
export function unexpectedObjectsSummary(
  schema: string,
  objects: readonly BlockingObject[],
): string {
  return `Schema "${schema}" holds ${namedObjects(objects)}, which Prisma did not create.`;
}
