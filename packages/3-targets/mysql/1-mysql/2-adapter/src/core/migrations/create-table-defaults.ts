/**
 * Literal defaults from `SHOW CREATE TABLE`. MySQL prints a 4-byte character in a character-column default as hex here, while `information_schema.COLUMNS.COLUMN_DEFAULT` is utf8mb3 and replaces that character with `?`.
 */

const HEX_DEFAULT = /^0x([0-9A-Fa-f]*)$/;
const CONSTRAINT_START =
  /^(?:CONSTRAINT|PRIMARY|UNIQUE|KEY|INDEX|FULLTEXT|SPATIAL|CHECK|FOREIGN)\b/i;

const SQL_ESCAPES: Readonly<Record<string, string>> = {
  '0': '\0',
  b: '\b',
  n: '\n',
  r: '\r',
  t: '\t',
  Z: '\x1a',
};

function skipSpace(sql: string, index: number): number {
  let cursor = index;
  while (cursor < sql.length && /\s/.test(sql.charAt(cursor))) cursor += 1;
  return cursor;
}

function readBacktickName(sql: string, index: number): { name: string; next: number } | undefined {
  if (sql.charAt(index) !== '`') return undefined;
  let name = '';
  for (let cursor = index + 1; cursor < sql.length; cursor += 1) {
    if (sql.charAt(cursor) === '`') {
      if (sql.charAt(cursor + 1) === '`') {
        name += '`';
        cursor += 1;
      } else {
        return { name, next: cursor + 1 };
      }
    } else {
      name += sql.charAt(cursor);
    }
  }
  return undefined;
}

function readQuotedString(sql: string, index: number): { value: string; next: number } | undefined {
  if (sql.charAt(index) !== "'") return undefined;
  let value = '';
  for (let cursor = index + 1; cursor < sql.length; cursor += 1) {
    const char = sql.charAt(cursor);
    if (char === '\\') {
      cursor += 1;
      const escaped = sql.charAt(cursor);
      value +=
        escaped === '%' || escaped === '_' ? `\\${escaped}` : (SQL_ESCAPES[escaped] ?? escaped);
    } else if (char === "'" && sql.charAt(cursor + 1) === "'") {
      value += "'";
      cursor += 1;
    } else if (char === "'") {
      return { value, next: cursor + 1 };
    } else {
      value += char;
    }
  }
  return undefined;
}

function utf8FromHex(hex: string): string | undefined {
  if (hex.length % 2 !== 0) return undefined;
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      Buffer.from(hex, 'hex'),
    );
  } catch {
    return undefined;
  }
}

function skipQuoted(sql: string, index: number): number {
  const quote = sql.charAt(index);
  if (quote === '`') return readBacktickName(sql, index)?.next ?? sql.length;
  if (quote === "'") return readQuotedString(sql, index)?.next ?? sql.length;
  return index + 1;
}

/** The body of the column list, between the parentheses that follow the table name. */
function columnListBody(createTable: string): string | undefined {
  let open = -1;
  for (let cursor = 0; cursor < createTable.length; cursor += 1) {
    const char = createTable.charAt(cursor);
    if (char === '`' || char === "'") {
      cursor = skipQuoted(createTable, cursor) - 1;
      continue;
    }
    if (char === '(') {
      open = cursor;
      break;
    }
  }
  if (open < 0) return undefined;
  let depth = 0;
  for (let cursor = open; cursor < createTable.length; cursor += 1) {
    const char = createTable.charAt(cursor);
    if (char === '`' || char === "'") {
      cursor = skipQuoted(createTable, cursor) - 1;
      continue;
    }
    if (char === '(') depth += 1;
    if (char === ')') {
      depth -= 1;
      if (depth === 0) return createTable.slice(open + 1, cursor);
    }
  }
  return undefined;
}

function splitDefinitions(body: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let depth = 0;
  for (let cursor = 0; cursor < body.length; cursor += 1) {
    const char = body.charAt(cursor);
    if (char === '`' || char === "'") {
      cursor = skipQuoted(body, cursor) - 1;
      continue;
    }
    if (char === '(') depth += 1;
    if (char === ')') depth -= 1;
    if (char === ',' && depth === 0) {
      parts.push(body.slice(start, cursor));
      start = cursor + 1;
    }
  }
  parts.push(body.slice(start));
  return parts;
}

function defaultKeywordAt(definition: string, index: number): boolean {
  if (index > 0 && /[A-Za-z0-9_]/.test(definition.charAt(index - 1))) return false;
  return (
    definition.slice(index, index + 7).toUpperCase() === 'DEFAULT' &&
    (index + 7 === definition.length || !/[A-Za-z0-9_]/.test(definition.charAt(index + 7)))
  );
}

function defaultClause(definition: string): string | undefined {
  let depth = 0;
  for (let cursor = 0; cursor < definition.length; cursor += 1) {
    const char = definition.charAt(cursor);
    if (char === '`' || char === "'") {
      cursor = skipQuoted(definition, cursor) - 1;
      continue;
    }
    if (char === '(') depth += 1;
    if (char === ')') depth -= 1;
    if (depth === 0 && defaultKeywordAt(definition, cursor)) {
      return definition.slice(skipSpace(definition, cursor + 7));
    }
  }
  return undefined;
}

function literalFromDefaultClause(clause: string): string | undefined {
  if (clause.startsWith('(')) return undefined;
  if (/^NULL\b/i.test(clause)) return undefined;
  const hex = HEX_DEFAULT.exec(clause.split(/\s/, 1)[0] ?? '');
  if (hex !== null) return utf8FromHex(hex[1] ?? '');
  if (clause.startsWith("'")) return readQuotedString(clause, 0)?.value;
  return undefined;
}

/** Each column's literal default in `SHOW CREATE TABLE`, as `information_schema` reports an unquoted `COLUMN_DEFAULT`. Expression defaults are left out. */
export function literalDefaultsFromCreateTable(createTable: string): ReadonlyMap<string, string> {
  const defaults = new Map<string, string>();
  const body = columnListBody(createTable);
  if (body === undefined) return defaults;
  for (const definition of splitDefinitions(body)) {
    const trimmed = definition.trim();
    if (trimmed.length === 0 || CONSTRAINT_START.test(trimmed)) continue;
    const named = readBacktickName(trimmed, 0);
    if (named === undefined) continue;
    const clause = defaultClause(trimmed.slice(named.next));
    if (clause === undefined) continue;
    const literal = literalFromDefaultClause(clause);
    if (literal !== undefined) defaults.set(named.name, literal);
  }
  return defaults;
}
