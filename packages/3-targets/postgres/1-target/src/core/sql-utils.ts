/**
 * Shared SQL utility functions for the Postgres target.
 *
 * These functions handle safe SQL identifier and literal escaping
 * with security validations to prevent injection and encoding issues.
 *
 * They live in `target-postgres` because both the control adapter (used at
 * emit time) and the runtime adapter (used at execute time) need the same
 * escaping/validation behavior, and the target package is the natural shared
 * home that both adapters can depend on without crossing planes.
 */

import { utf8ByteLength } from '@internal/utils/text';
import { postgresError } from './errors';

const MAX_IDENTIFIER_BYTES = 63;

const MAX_UTF8_BYTES_PER_UTF16_UNIT = 3;

/**
 * Validates and quotes a PostgreSQL identifier (table, column, type, schema names).
 *
 * Security validations:
 * - Rejects null bytes which could cause truncation or unexpected behavior
 * - Rejects empty identifiers
 * - Warns on identifiers exceeding PostgreSQL's 63-byte limit
 *
 * @throws `CONTRACT.IDENTIFIER_INVALID` structured error If the identifier contains null bytes or is empty
 */
export function quoteIdentifier(identifier: string): string {
  if (identifier.length === 0) {
    throw postgresError('CONTRACT.IDENTIFIER_INVALID', 'Identifier cannot be empty', {
      meta: { value: identifier, context: 'identifier' },
    });
  }
  if (identifier.includes('\0')) {
    throw postgresError('CONTRACT.IDENTIFIER_INVALID', 'Identifier cannot contain null bytes', {
      meta: { value: identifier.replace(/\0/g, '\\0'), context: 'identifier' },
    });
  }
  if (
    identifier.length * MAX_UTF8_BYTES_PER_UTF16_UNIT > MAX_IDENTIFIER_BYTES &&
    utf8ByteLength(identifier) > MAX_IDENTIFIER_BYTES
  ) {
    console.warn(
      `Identifier "${identifier.slice(0, 20)}..." exceeds PostgreSQL's ${MAX_IDENTIFIER_BYTES}-byte limit and will be truncated`,
    );
  }
  return identifier.includes('"') ? `"${identifier.replaceAll('"', '""')}"` : `"${identifier}"`;
}

/**
 * Escapes a string literal for safe use in SQL statements.
 *
 * Security validations:
 * - Rejects null bytes which could cause truncation or unexpected behavior
 *
 * Note: This assumes PostgreSQL's `standard_conforming_strings` is ON (default since PG 9.1).
 * Backslashes are treated as literal characters, not escape sequences.
 *
 * @throws `CONTRACT.IDENTIFIER_INVALID` structured error If the value contains null bytes
 */
export function escapeLiteral(value: string): string {
  if (value.includes('\0')) {
    throw postgresError('CONTRACT.IDENTIFIER_INVALID', 'Literal value cannot contain null bytes', {
      meta: { value: value.replace(/\0/g, '\\0'), context: 'literal' },
    });
  }
  return value.replace(/'/g, "''");
}

/**
 * Builds a qualified name (schema.object) with proper quoting.
 */
export function qualifyName(schemaName: string, objectName: string): string {
  return `${quoteIdentifier(schemaName)}.${quoteIdentifier(objectName)}`;
}

/**
 * Quotes a possibly dot-qualified name segment-by-segment:
 * `order_status` -> `"order_status"`, `auth.aal_level` -> `"auth"."aal_level"`.
 * A single-segment name round-trips to exactly {@link quoteIdentifier}; whole-
 * string quoting (`"auth.aal_level"`) would be one wrong identifier.
 */
export function quoteQualifiedName(name: string): string {
  return name
    .split('.')
    .map((segment) => quoteIdentifier(segment))
    .join('.');
}

/**
 * Validates that an enum value doesn't exceed PostgreSQL's label length limit.
 *
 * PostgreSQL enum labels have a maximum length of NAMEDATALEN-1 (63 bytes by default).
 * Unlike identifiers, enum labels that exceed this limit cause an error rather than
 * silent truncation.
 *
 * @param value - The enum value to validate
 * @param enumTypeName - Name of the enum type (for error messages)
 * @throws `CONTRACT.IDENTIFIER_INVALID` structured error If the value exceeds the maximum length
 */
export function validateEnumValueLength(value: string, enumTypeName: string): void {
  if (utf8ByteLength(value) > MAX_IDENTIFIER_BYTES) {
    throw postgresError(
      'CONTRACT.IDENTIFIER_INVALID',
      `Enum value "${value.slice(0, 20)}..." for type "${enumTypeName}" exceeds PostgreSQL's ` +
        `${MAX_IDENTIFIER_BYTES}-byte label limit`,
      { meta: { value, context: 'enum-label' } },
    );
  }
}

/** The quotes this target's SQL knows, for the check of SQL a migration writes into a statement. */
export const POSTGRES_QUOTING = [
  { open: "E'", close: "'", doubledCloseEscapes: true, backslashEscapes: true },
  { open: "'", close: "'", doubledCloseEscapes: true, backslashEscapes: false },
  { open: '"', close: '"', doubledCloseEscapes: true, backslashEscapes: false },
] as const;

function isTextLikeTypeText(typeText: string): boolean {
  return (
    typeText === 'text' ||
    typeText === 'varchar' ||
    typeText.startsWith('varchar(') ||
    typeText === 'character varying' ||
    typeText.startsWith('character varying(') ||
    typeText === 'char' ||
    typeText.startsWith('char(') ||
    typeText === 'character' ||
    typeText.startsWith('character(')
  );
}

function literalNeedsCast(value: unknown, typeText: string): boolean {
  if (typeof value === 'number') return !Number.isFinite(value);
  if (typeof value === 'string') return !isTextLikeTypeText(typeText);
  return typeof value === 'object' && value !== null;
}

/** A value's literal without a cast: SQL NULL, a bare number or boolean, or quoted text. */
function literalText(value: unknown): string {
  if (value === null) return 'NULL';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number')
    return Number.isFinite(value) ? String(value) : `'${String(value)}'`;
  if (typeof value === 'bigint') return String(value);
  if (typeof value === 'string') return `'${escapeLiteral(value)}'`;
  if (value instanceof Uint8Array) {
    const hex = Array.from(value)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return `'\\x${hex}'`;
  }
  if (typeof value === 'object') return `'${escapeLiteral(JSON.stringify(value))}'`;
  throw postgresError(
    'CONTRACT.PACK_CONTRIBUTION_INVALID',
    `pgRenderDdlExecuteRequest: unexpected wire type "${typeof value}"`,
    { meta: { wireType: typeof value } },
  );
}

/**
 * A value as DDL writes it for a column of `typeText`: `ARRAY[...]` of each element's literal, cast to the list type, for a list written to a list type, and otherwise the value's literal, cast to the column type where PostgreSQL would read it as another type. `value` is what the driver exchanges for the column, with a `Date` already written as text.
 */
export function inlineLiteral(value: unknown, typeText: string): string {
  if (Array.isArray(value) && typeText.endsWith('[]')) {
    if (value.length === 0) return "'{}'";
    return `ARRAY[${value.map(literalText).join(', ')}]::${typeText}`;
  }
  const text = literalText(value);
  return literalNeedsCast(value, typeText) ? `${text}::${typeText}` : text;
}

/**
 * The `lc_monetary` the control plane runs under, set for its own transactions only. PostgreSQL reads a money literal's separators and fraction digits, and stores its units, by the session's monetary locale: under `de_DE` `'12.50'::money` is 1250.00, and under `ja_JP` it is stored in whole yen. Under C a literal is read and stored in cents exactly, and money prints in the form the `pg/money` codec reads.
 */
export const CONTROL_PLANE_LC_MONETARY = 'C';
