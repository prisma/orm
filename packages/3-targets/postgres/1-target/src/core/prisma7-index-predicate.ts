import { pgBool, pgInt2, pgInt4, pgInt8, pgText, pgVarchar } from './data-types';
import { DEFAULT_NAMESPACE_ID } from './namespace-ids';
import { escapeLiteral, quoteIdentifier } from './sql-utils';

interface IndexComparison {
  readonly columnName: string;
  readonly column: { readonly dataType: string };
  readonly list: boolean;
  readonly nativeEnum:
    | {
        readonly namespaceId: string;
        readonly typeName: string;
        readonly members: readonly { readonly value: string }[];
      }
    | undefined;
  readonly not: boolean;
  readonly value:
    | { readonly kind: 'null' }
    | { readonly kind: 'boolean'; readonly value: boolean }
    | { readonly kind: 'number' | 'string'; readonly value: string };
}

const words = (text: string): ReadonlySet<string> => new Set(text.trim().split(/\s+/));

/** The keywords PostgreSQL 15 to 18 all quote when they print an identifier: those `pg_get_keywords()` does not list as unreserved. */
const QUOTED_KEYWORDS = words(`
  all analyse analyze and any array as asc asymmetric authorization between bigint binary bit boolean both case cast char character check coalesce collate collation column concurrently constraint
  create cross current_catalog current_date current_role current_schema current_time current_timestamp current_user dec decimal default deferrable desc distinct do else end except exists extract false
  fetch float for foreign freeze from full grant greatest group grouping having ilike in initially inner inout int integer intersect interval into is isnull join lateral leading least left like limit
  localtime localtimestamp national natural nchar none normalize not notnull null nullif numeric offset on only or order out outer overlaps overlay placing position precision primary real references
  returning right row select session_user setof similar smallint some substring symmetric table tablesample then time timestamp to trailing treat trim true union unique user using values varchar
  variadic verbose when where window with xmlattributes xmlconcat xmlelement xmlexists xmlforest xmlnamespaces xmlparse xmlpi xmlroot xmlserialize xmltable`);

/** The keywords only some of PostgreSQL 15 to 18 quote. */
const KEYWORDS_QUOTED_BY_SOME_VERSIONS = words(`
  json json_array json_arrayagg json_exists json_object json_objectagg json_query json_scalar json_serialize json_table json_value merge_action system_user`);

/** The types of `pg_catalog` in PostgreSQL 15 to 19, but for those that start with `pg_` or `_`. */
const CATALOG_TYPES = words(`
  aclitem any anyarray anycompatible anycompatiblearray anycompatiblemultirange anycompatiblenonarray anycompatiblerange anyelement anyenum anymultirange anynonarray anyrange bit bool box
  bpchar bytea char cid cidr circle cstring date datemultirange daterange event_trigger fdw_handler float4 float8 gtsvector index_am_handler inet int2 int2vector int4 int4multirange int4range
  int8 int8multirange int8range internal interval json jsonb jsonpath language_handler line lseg macaddr macaddr8 money name numeric nummultirange numrange oid oid8 oidvector path point
  polygon record refcursor regclass regcollation regconfig regdatabase regdictionary regnamespace regoper regoperator regproc regprocedure regrole regtype table_am_handler text tid time
  timestamp timestamptz timetz trigger tsm_handler tsmultirange tsquery tsrange tstzmultirange tstzrange tsvector txid_snapshot unknown uuid varbit varchar void xid xid8 xml`);

const INTEGER_TYPES: ReadonlySet<string> = new Set([pgInt2.id, pgInt4.id, pgInt8.id]);

/** `name` as PostgreSQL prints it, or `undefined` when that depends on its version. */
function printedIdentifier(name: string): string | undefined {
  if (KEYWORDS_QUOTED_BY_SOME_VERSIONS.has(name)) return undefined;
  return /^[a-z_][a-z0-9_]*$/.test(name) && !QUOTED_KEYWORDS.has(name)
    ? name
    : quoteIdentifier(name);
}

/** The type as PostgreSQL prints it when `public` is on the `search_path` and no other schema with an enum is, or `undefined` when its version decides or a type of `pg_catalog`, which is searched first, may have the name. */
function printedEnumType(namespaceId: string, typeName: string): string | undefined {
  const type = printedIdentifier(typeName);
  if (namespaceId === DEFAULT_NAMESPACE_ID) {
    return CATALOG_TYPES.has(typeName) || /^(pg)?_/.test(typeName) ? undefined : type;
  }
  const schema = printedIdentifier(namespaceId);
  return schema === undefined || type === undefined ? undefined : `${schema}.${type}`;
}

function printedValue({ column, nativeEnum, value }: IndexComparison): string | undefined {
  if (value.kind === 'null') return undefined;
  if (value.kind === 'boolean') return column.dataType === pgBool.id ? `${value.value}` : undefined;
  if (value.kind === 'number') {
    const int4 = Number(value.value) | 0;
    if (!INTEGER_TYPES.has(column.dataType) || String(int4) !== value.value) return undefined;
    return int4 < 0 ? `'${int4}'::integer` : value.value;
  }
  const literal = `'${escapeLiteral(value.value)}'`;
  if (column.dataType === pgText.id || column.dataType === pgVarchar.id) return `${literal}::text`;
  if (!nativeEnum?.members.some((member) => member.value === value.value)) return undefined;
  const type = printedEnumType(nativeEnum.namespaceId, nativeEnum.typeName);
  return type === undefined ? undefined : `${literal}::${type}`;
}

function printedComparison(comparison: IndexComparison): string | undefined {
  const { columnName, column, list, not, value } = comparison;
  const name = printedIdentifier(columnName);
  if (name === undefined) return undefined;
  if (value.kind === 'null') return `(${name} IS ${not ? 'NOT NULL' : 'NULL'})`;
  const printed = list ? undefined : printedValue(comparison);
  if (printed === undefined) return undefined;
  const operand = column.dataType === pgVarchar.id ? `(${name})::text` : name;
  return `(${operand} ${not ? '<>' : '='} ${printed})`;
}

/** The predicate as `pg_get_expr` prints it, for the forms measured on PostgreSQL 15 to 18; `undefined` when a comparison has another form or there is none. */
export function prisma7IndexPredicate(comparisons: readonly IndexComparison[]): string | undefined {
  const printed = comparisons.map(printedComparison);
  if (printed.length === 0 || printed.includes(undefined)) return undefined;
  return printed.length === 1 ? printed[0] : `(${printed.join(' AND ')})`;
}
