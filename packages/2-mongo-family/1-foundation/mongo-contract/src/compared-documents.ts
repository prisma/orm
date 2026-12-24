import { extendedJsonKeyOf } from '@internal/mongo-value/stored-values';

/** The keys of a reference, `{ $ref, $id, $db }`, which is a value although its keys look like operators. */
const REFERENCE_KEYS: ReadonlySet<string> = new Set(['$ref', '$id', '$db']);

const COMPARISONS: ReadonlySet<string> = new Set(['$eq', '$ne', '$gt', '$gte', '$lt', '$lte']);
const LIST_COMPARISONS: ReadonlySet<string> = new Set(['$in', '$nin', '$all']);

export interface ReorderedDocument {
  readonly path: string;
  /** The field the document is compared with, as a path. */
  readonly field: string;
  readonly keys: readonly string[];
}

function isDocument(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isOperator(key: string | undefined): boolean {
  return key?.startsWith('$') === true && !REFERENCE_KEYS.has(key);
}

function inValue(value: unknown, path: string, field: string): ReorderedDocument | undefined {
  if (Array.isArray(value))
    return firstOf(value, (entry, i) => inValue(entry, `${path}.${i}`, field));
  if (!isDocument(value)) return undefined;
  if (extendedJsonKeyOf(value) !== undefined) {
    return inValue(value['$scope'], `${path}.$scope`, `${field}.$scope`);
  }
  const keys = Object.keys(value);
  if ([...keys].sort().join('\0') !== keys.join('\0')) return { path, field, keys };
  return firstOf(Object.entries(value), ([key, entry]) =>
    inValue(entry, `${path}.${key}`, `${field}.${key}`),
  );
}

function firstOf<Entry>(
  entries: readonly Entry[],
  find: (entry: Entry, index: number) => ReorderedDocument | undefined,
): ReorderedDocument | undefined {
  for (const [index, entry] of entries.entries()) {
    const found = find(entry, index);
    if (found !== undefined) return found;
  }
  return undefined;
}

function inCondition(
  condition: unknown,
  path: string,
  field: string,
): ReorderedDocument | undefined {
  const isOfOperators =
    isDocument(condition) &&
    extendedJsonKeyOf(condition) === undefined &&
    isOperator(Object.keys(condition)[0]);
  if (!isOfOperators) return inValue(condition, path, field);
  return firstOf(Object.entries(condition), ([operator, operand]) => {
    const at = `${path}.${operator}`;
    if (COMPARISONS.has(operator)) return inValue(operand, at, field);
    if (LIST_COMPARISONS.has(operator) && Array.isArray(operand)) {
      return firstOf(operand, (entry, i) => inValue(entry, `${at}.${i}`, field));
    }
    return operator === '$not' ? inCondition(operand, at, field) : undefined;
  });
}

/**
 * The first document a filter in stored form compares a field with whose keys are not sorted. MongoDB compares a whole document with its fields in order, and a contract is written with every key sorted, so the index would look for another document.
 */
export function reorderedDocumentIn(
  filter: Readonly<Record<string, unknown>>,
  path = '',
): ReorderedDocument | undefined {
  return firstOf(Object.entries(filter), ([key, entry]) => {
    const at = path === '' ? key : `${path}.${key}`;
    if (!isOperator(key)) return inCondition(entry, at, key);
    return Array.isArray(entry)
      ? firstOf(entry, (branch, i) =>
          isDocument(branch) ? reorderedDocumentIn(branch, `${at}.${i}`) : undefined,
        )
      : undefined;
  });
}
