import { deserializeJsonObject } from './json-protocol'
import { QueryPlanNode } from './query-plan'
import { UserFacingError } from './user-facing-error'
import { doKeysMatch } from './utils'

export type BatchResponse = MultiBatchResponse | CompactedBatchResponse

export type MultiBatchResponse = {
  type: 'multi'
  plans: QueryPlanNode[]
}

export type CompactedBatchResponse = {
  type: 'compacted'
  plan: QueryPlanNode
  arguments: Record<string, {}>[]
  nestedSelection: string[]
  keys: string[]
  expectNonEmpty: boolean
}

/**
 * Checks if a value is a placeholder.
 * Handles both formats: `{ $type: 'Param', value: { name: '...' } }` and `{ prisma__type: 'param', prisma__value: { name: '...' } }`
 */
function isPlaceholder(
  value: unknown,
): value is { $type: 'Param'; value: { name: string } } | { prisma__type: 'param'; prisma__value: { name: string } } {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const obj = value as Record<string, unknown>
  if ('$type' in obj && obj.$type === 'Param') {
    return true
  }
  if ('prisma__type' in obj && obj.prisma__type === 'param') {
    return true
  }
  return false
}

function getPlaceholderName(
  value: { $type: 'Param'; value: { name: string } } | { prisma__type: 'param'; prisma__value: { name: string } },
): string | undefined {
  if ('prisma__type' in value) {
    return value.prisma__value?.name
  }
  return (value as { value: { name: string } }).value.name
}

function resolveArgPlaceholders(
  args: Record<string, {}>,
  placeholderValues: Record<string, unknown>,
): Record<string, {}> {
  const resolved: Record<string, {}> = {}
  for (const [key, value] of Object.entries(args)) {
    resolved[key] = value
    if (isPlaceholder(value)) {
      const placeholderName = getPlaceholderName(value)
      if (placeholderName && placeholderName in placeholderValues) {
        resolved[key] = placeholderValues[placeholderName] as {}
      }
    }
  }
  return resolved
}

/**
 * Converts the result of a compacted query back to result objects analogous to what queries
 * would return when executed individually.
 */
export function convertCompactedRows(
  rows: {}[],
  compiledBatch: CompactedBatchResponse,
  placeholderValues: Record<string, unknown> = {},
): unknown[] {
  // a list of objects that contain the keys of every row
  const keysPerRow = rows.map((item) =>
    compiledBatch.keys.reduce((acc, key) => {
      acc[key] = deserializeJsonObject(item[key])
      return acc
    }, {}),
  )

  // the selections inferred from the request, used to filter unwanted columns from the results
  const selection = new Set(compiledBatch.nestedSelection)

  const rowsByKey = indexRowsByKey(keysPerRow, compiledBatch.keys)

  return compiledBatch.arguments.map((args) => {
    const resolvedArgs = resolveArgPlaceholders(args, placeholderValues)

    // we find the index of the row that matches the input arguments - this is the row we want
    // to return minus any extra columns not present in the selection
    const rowIndex = findRowIndex(keysPerRow, rowsByKey, compiledBatch.keys, resolvedArgs)
    if (rowIndex === -1) {
      if (compiledBatch.expectNonEmpty) {
        return new UserFacingError(
          'An operation failed because it depends on one or more records that were required but not found',
          'P2025',
        )
      } else {
        return null
      }
    } else {
      const selected = Object.entries(rows[rowIndex]).filter(([k]) => selection.has(k))
      return Object.fromEntries(selected)
    }
  })
}

type PrimitiveKeyType = 'string' | 'number' | 'boolean'

type RowsByKey = {
  types: PrimitiveKeyType[]
  indexByKey: Map<string, number>
}

/**
 * Indexes the rows by their key values, so that each argument finds its row without scanning
 * all rows. Only key columns that hold one primitive type in every row are indexed: for those,
 * `doKeysMatch` is plain `===`. Any other column (Decimal, bigint, Date, bytes, objects, mixed
 * types) returns `undefined`, and the caller falls back to the linear scan.
 */
function indexRowsByKey(keysPerRow: Record<string, unknown>[], keys: string[]): RowsByKey | undefined {
  const first = keysPerRow[0]
  if (first === undefined) {
    return undefined
  }
  const types: PrimitiveKeyType[] = []
  for (const key of keys) {
    const type = primitiveKeyType(first[key])
    if (type === undefined) {
      return undefined
    }
    types.push(type)
  }

  const indexByKey = new Map<string, number>()
  for (let i = 0; i < keysPerRow.length; i++) {
    const rowKeys = keysPerRow[i]
    if (keys.some((key, j) => primitiveKeyType(rowKeys[key]) !== types[j])) {
      return undefined
    }
    const indexKey = JSON.stringify(keys.map((key) => rowKeys[key]))
    // keep the first row, as `findIndex` does
    if (!indexByKey.has(indexKey)) {
      indexByKey.set(indexKey, i)
    }
  }
  return { types, indexByKey }
}

function findRowIndex(
  keysPerRow: Record<string, unknown>[],
  rowsByKey: RowsByKey | undefined,
  keys: string[],
  args: Record<string, unknown>,
): number {
  if (rowsByKey !== undefined && hasExactlyKeys(args, keys)) {
    if (keys.every((key, j) => primitiveKeyType(args[key]) === rowsByKey.types[j])) {
      return rowsByKey.indexByKey.get(JSON.stringify(keys.map((key) => args[key]))) ?? -1
    }
  }
  return keysPerRow.findIndex((rowKeys) => doKeysMatch(rowKeys, args))
}

function hasExactlyKeys(args: Record<string, unknown>, keys: string[]): boolean {
  const argKeys = Object.keys(args)
  return argKeys.length === keys.length && keys.every((key) => Object.hasOwn(args, key))
}

function primitiveKeyType(value: unknown): PrimitiveKeyType | undefined {
  switch (typeof value) {
    case 'string':
      return 'string'
    case 'boolean':
      return 'boolean'
    case 'number':
      // NaN never matches itself under `===`, and JSON.stringify turns non-finite numbers into null
      return Number.isFinite(value) ? 'number' : undefined
    default:
      return undefined
  }
}
