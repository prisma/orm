import type { JsonValue } from '@internal/contract/types';
import {
  checkAborted,
  raceAgainstAbort,
  runtimeError,
} from '@internal/framework-components/runtime';
import type {
  AnyQueryAst,
  Codec,
  ContractCodecRegistry,
  ProjectionItem,
  RawQueryAst,
  SqlCodecCallContext,
} from '@internal/sql-relational-core/ast';
import { readsDirectly } from '@internal/sql-relational-core/family-wiring';
import { blindCast } from '@internal/utils/casts';
import { isInvariantError } from '@internal/utils/invariant-error';
import { isStructuredError } from '@internal/utils/structured-error';
import type { NonExhaustive } from '@internal/utils/types';

type ColumnRef = { table: string; column: string };

export type ListDecoder = (
  wireValue: unknown,
  decodeElement: (value: unknown) => Promise<unknown>,
) => Promise<readonly unknown[]> | readonly unknown[];

export const sqlNativeArrayListDecoder: ListDecoder = async (wireValue, decodeElement) => {
  if (!Array.isArray(wireValue)) {
    throw new TypeError(
      `expected an array from the driver for many-typed column, got ${typeof wireValue}`,
    );
  }
  const decoded: unknown[] = [];
  for (const elem of wireValue) {
    decoded.push(await decodeElement(elem));
  }
  return decoded;
};

export interface DecodeContext {
  readonly aliases: ReadonlyArray<string> | undefined;
  readonly codecs: ReadonlyMap<string, Codec>;
  readonly columnRefs: ReadonlyMap<string, ColumnRef>;
  readonly includeAliases: ReadonlySet<string>;
  readonly manyAliases: ReadonlySet<string>;
  /**
   * Where {@link DecodeContext.aliases} came from, which decides how a row
   * that lacks one of them reads: a projection the builder wrote is the
   * runtime's own doing, while a row spec is the author's declaration about a
   * statement the runtime never inspected.
   */
  readonly aliasSource: NonExhaustive<'projection' | 'row-spec'>;
}

const WIRE_PREVIEW_LIMIT = 100;
const EMPTY_INCLUDE_ALIASES: ReadonlySet<string> = new Set<string>();

function projectionListFromAst(
  ast: Exclude<AnyQueryAst, RawQueryAst>,
): ReadonlyArray<ProjectionItem> | undefined {
  if (ast.kind === 'select') {
    return ast.projection;
  }
  return ast.returning;
}

function resolveProjectionCodec(
  item: ProjectionItem,
  contractCodecs: ContractCodecRegistry | undefined,
): Codec | undefined {
  if (item.codec && contractCodecs) {
    return contractCodecs.forCodecRef(item.codec);
  }
  return undefined;
}

const EMPTY_MANY_ALIASES: ReadonlySet<string> = new Set<string>();

function undecodedContext(): DecodeContext {
  return {
    aliases: undefined,
    codecs: new Map(),
    columnRefs: new Map(),
    includeAliases: EMPTY_INCLUDE_ALIASES,
    manyAliases: EMPTY_MANY_ALIASES,
    aliasSource: 'projection',
  };
}

/**
 * Decode context for a raw statement: the columns come from the row spec its
 * author declared at the terminator, and each carries the codec that decodes
 * it. A statement that reports an affected-row count declares no columns, so
 * its single stats row passes through undecoded.
 *
 * The spec is the only description of the result — the runtime never parses
 * the SQL — so it is also what a mismatched result set is measured against.
 */
function rawQueryDecodeContext(
  ast: RawQueryAst,
  contractCodecs: ContractCodecRegistry | undefined,
): DecodeContext {
  if (ast.result.kind === 'affected-count') {
    return undecodedContext();
  }

  const aliases: string[] = [];
  const codecs = new Map<string, Codec>();
  const manyAliases = new Set<string>();
  for (const [name, column] of Object.entries(ast.result.columns)) {
    aliases.push(name);
    const codec = column.codec ?? { codecId: column.codecId };
    if (contractCodecs) {
      codecs.set(name, contractCodecs.forCodecRef(codec));
    }
    if (codec.many) {
      manyAliases.add(name);
    }
  }

  return {
    aliases,
    codecs,
    columnRefs: new Map(),
    includeAliases: EMPTY_INCLUDE_ALIASES,
    manyAliases,
    aliasSource: 'row-spec',
  };
}

export function buildDecodeContext(
  ast: AnyQueryAst,
  contractCodecs: ContractCodecRegistry | undefined,
): DecodeContext {
  if (ast.kind === 'raw-query') {
    return rawQueryDecodeContext(ast, contractCodecs);
  }

  const projection = projectionListFromAst(ast);
  if (!projection || projection.length === 0) {
    return undecodedContext();
  }

  const aliases: string[] = [];
  const codecs = new Map<string, Codec>();
  const columnRefs = new Map<string, ColumnRef>();
  const includeAliases = new Set<string>();
  const manyAliases = new Set<string>();

  for (const item of projection) {
    aliases.push(item.alias);

    const codec = resolveProjectionCodec(item, contractCodecs);
    if (codec) {
      codecs.set(item.alias, codec);
    }

    if (item.codec?.many) {
      manyAliases.add(item.alias);
    }

    if (item.expr.kind === 'column-ref') {
      columnRefs.set(item.alias, {
        table: item.expr.table,
        column: item.expr.column,
      });
    } else if (item.expr.kind === 'subquery' || item.expr.kind === 'json-array-agg') {
      includeAliases.add(item.alias);
    }
  }

  return { aliases, codecs, columnRefs, includeAliases, manyAliases, aliasSource: 'projection' };
}

function previewWireValue(wireValue: unknown): string {
  if (typeof wireValue === 'string') {
    return wireValue.length > WIRE_PREVIEW_LIMIT
      ? `${wireValue.substring(0, WIRE_PREVIEW_LIMIT)}...`
      : wireValue;
  }
  return String(wireValue).substring(0, WIRE_PREVIEW_LIMIT);
}

function wrapDecodeFailure(
  error: unknown,
  alias: string,
  ref: ColumnRef | undefined,
  codec: Codec,
  wireValue: unknown,
): never {
  if (isInvariantError(error)) throw error;
  const message = error instanceof Error ? error.message : String(error);
  const target = ref ? `${ref.table}.${ref.column}` : alias;
  const wrapped = runtimeError(
    'RUNTIME.DECODE_FAILED',
    `Failed to decode column ${target} with codec '${codec.id}': ${message}`,
    {
      ...(ref ? { table: ref.table, column: ref.column } : { alias }),
      codec: codec.id,
      wirePreview: previewWireValue(wireValue),
    },
  );
  wrapped.cause = error;
  throw wrapped;
}

function wrapIncludeAggregateFailure(error: unknown, alias: string, wireValue: unknown): never {
  const message = error instanceof Error ? error.message : String(error);
  const wrapped = runtimeError(
    'RUNTIME.DECODE_FAILED',
    `Failed to parse JSON array for include alias '${alias}': ${message}`,
    {
      alias,
      wirePreview: previewWireValue(wireValue),
    },
  );
  wrapped.cause = error;
  throw wrapped;
}

type IncludeAggregateValue = JsonValue | readonly unknown[];

function decodeIncludeAggregate(alias: string, wireValue: unknown): IncludeAggregateValue {
  if (wireValue === null || wireValue === undefined) {
    return [];
  }

  try {
    if (typeof wireValue === 'string') {
      return JSON.parse(wireValue);
    }
    if (typeof wireValue === 'object') {
      // Driver layer has already parsed the JSON wire value (pg returns
      // json / jsonb columns as JS values). Pass through unchanged —
      // both row include arrays (`json_agg`) and scalar / combine
      // include envelopes (`json_build_object`) flow through this path,
      // each with their own downstream shape decoder.
      return blindCast<IncludeAggregateValue, 'JSON aggregates are already parsed by the driver'>(
        wireValue,
      );
    }
    return JSON.parse(String(wireValue));
  } catch (error) {
    wrapIncludeAggregateFailure(error, alias, wireValue);
  }
}

type DecodedRow = Record<string, unknown>;

/** Where a column's value is in a row: under its alias in a record, at its position in a list of values. */
type Cells = Readonly<Record<string | number, unknown>>;

interface ColumnReader {
  readonly alias: string;
  readonly cell: string | number;
  readonly read: (wireValue: unknown) => unknown;
  /** `include` columns are read last, so that a codec's failure is reported before a malformed include. */
  readonly turn: 'now' | 'waits' | 'include';
}

/** Reads one row, without a promise unless a column has to wait. */
export type RowDecoder<Source> = (row: Source) => DecodedRow | Promise<DecodedRow>;

const unchanged = (wireValue: unknown): unknown => wireValue;

/**
 * Structured envelopes (any dotted `code`, per `isStructuredError`) thrown by a codec are stable by construction and pass through unchanged; every other failure is wrapped in `RUNTIME.DECODE_FAILED`. Symmetric with the encode side.
 */
function decodeFailure(
  error: unknown,
  alias: string,
  ref: ColumnRef | undefined,
  codec: Codec,
  wireValue: unknown,
): never {
  if (isStructuredError(error)) throw error;
  wrapDecodeFailure(error, alias, ref, codec, wireValue);
}

/**
 * How one column is read. The codec's call context names the column when the cell comes from a single one, as `wrapDecodeFailure` does; aggregates and computed projections get no `column`.
 *
 * A list column is taken apart by the `ListDecoder`, which awaits each element, so it always waits; an element's failure names the element.
 */
function columnReader(
  alias: string,
  cell: string | number,
  decodeCtx: DecodeContext,
  rowCtx: SqlCodecCallContext,
  listDecoder: ListDecoder,
): ColumnReader {
  if (decodeCtx.includeAliases.has(alias)) {
    return {
      alias,
      cell,
      turn: 'include',
      read: (wireValue) => decodeIncludeAggregate(alias, wireValue),
    };
  }

  const codec = decodeCtx.codecs.get(alias);
  if (!codec) {
    return { alias, cell, turn: 'now', read: unchanged };
  }

  const ref = decodeCtx.columnRefs.get(alias);
  const { column: _drop, ...rowCtxWithoutColumn } = rowCtx;
  const ctx: SqlCodecCallContext = ref
    ? { ...rowCtxWithoutColumn, column: { table: ref.table, name: ref.column } }
    : rowCtxWithoutColumn;

  if (decodeCtx.manyAliases.has(alias)) {
    const decodeElement = async (element: unknown): Promise<unknown> => {
      if (element === null || element === undefined) return null;
      try {
        return await codec.fromWire(element, ctx);
      } catch (error) {
        decodeFailure(error, alias, ref, codec, element);
      }
    };
    return {
      alias,
      cell,
      turn: 'waits',
      read: async (wireValue) => {
        try {
          return await listDecoder(wireValue, decodeElement);
        } catch (error) {
          decodeFailure(error, alias, ref, codec, wireValue);
        }
      },
    };
  }

  if (readsDirectly(codec)) {
    return {
      alias,
      cell,
      turn: 'now',
      read: (wireValue) => {
        if (wireValue === null) return null;
        try {
          return codec.fromWireSync(wireValue, ctx);
        } catch (error) {
          decodeFailure(error, alias, ref, codec, wireValue);
        }
      },
    };
  }

  return {
    alias,
    cell,
    turn: 'waits',
    read: async (wireValue) => {
      try {
        return await codec.fromWire(wireValue, ctx);
      } catch (error) {
        decodeFailure(error, alias, ref, codec, wireValue);
      }
    },
  };
}

function missingAliasError(
  source: DecodeContext['aliasSource'],
  alias: string,
  aliases: ReadonlyArray<string>,
  resultColumns: readonly string[],
) {
  switch (source) {
    case 'row-spec':
      return runtimeError(
        'RUNTIME.RAW_ROW_COLUMN_MISSING',
        `Raw statement result has no column "${alias}", which its row spec declares`,
        { column: alias, declaredColumns: aliases, resultColumns },
      );
    case 'projection':
      return runtimeError('RUNTIME.DECODE_FAILED', `Row missing projection alias "${alias}"`, {
        alias,
        expectedAliases: aliases,
        presentKeys: resultColumns,
      });
    default:
      return runtimeError('RUNTIME.DECODE_FAILED', `Row missing column "${alias}"`, {
        alias,
        aliasSource: source,
        expectedAliases: aliases,
        presentKeys: resultColumns,
      });
  }
}

/**
 * Reads the cells of one row, column by column. Every value that needs no waiting is read first and the columns that wait are started after it: a direct codec that throws would otherwise leave a promise behind that nobody handles. The columns that wait run concurrently, and an abort ends the wait with `RUNTIME.ABORTED` (`{ phase: 'decode' }`) even when a codec ignores the signal; such a codec finishes in the background.
 */
function decodeCells(
  cells: Cells,
  columns: readonly ColumnReader[],
  rowCtx: SqlCodecCallContext,
): DecodedRow | Promise<DecodedRow> {
  const decoded: DecodedRow = {};
  let waiting: ColumnReader[] | undefined;
  let includes: ColumnReader[] | undefined;
  for (const column of columns) {
    const wireValue = cells[column.cell];
    if (column.turn === 'now') {
      decoded[column.alias] = column.read(wireValue);
    } else if (column.turn === 'include') {
      decoded[column.alias] = undefined;
      includes ??= [];
      includes.push(column);
    } else {
      decoded[column.alias] = null;
      if (wireValue !== null) {
        waiting ??= [];
        waiting.push(column);
      }
    }
  }
  checkAborted(rowCtx, 'decode');
  if (waiting !== undefined) {
    return decodeWaitingCells(cells, decoded, waiting, includes, rowCtx.signal);
  }
  return includes === undefined ? decoded : decodeNow(cells, decoded, includes);
}

function decodeNow(
  cells: Cells,
  decoded: DecodedRow,
  columns: readonly ColumnReader[],
): DecodedRow {
  for (const { alias, cell, read } of columns) {
    decoded[alias] = read(cells[cell]);
  }
  return decoded;
}

async function decodeWaitingCells(
  cells: Cells,
  decoded: DecodedRow,
  waiting: readonly ColumnReader[],
  includes: readonly ColumnReader[] | undefined,
  signal: AbortSignal | undefined,
): Promise<DecodedRow> {
  const work = Promise.all(waiting.map(({ cell, read }) => read(cells[cell])));
  const settled = await raceAgainstAbort(work, signal, 'decode');
  waiting.forEach(({ alias }, index) => {
    decoded[alias] = settled[index];
  });
  return includes === undefined ? decoded : decodeNow(cells, decoded, includes);
}

/** Decodes rows that arrive as records, keyed by column name. */
export function recordDecoder(
  decodeCtx: DecodeContext,
  rowCtx: SqlCodecCallContext,
  listDecoder: ListDecoder,
): RowDecoder<Readonly<Record<string, unknown>>> {
  const { aliases, aliasSource } = decodeCtx;
  const readersOf = (names: readonly string[]) =>
    names.map((name) => columnReader(name, name, decodeCtx, rowCtx, listDecoder));
  const declared = aliases && readersOf(aliases);

  return (row) => {
    checkAborted(rowCtx, 'decode');
    if (aliases === undefined || declared === undefined) {
      return decodeCells(row, readersOf(Object.keys(row)), rowCtx);
    }
    for (const alias of aliases) {
      if (!Object.hasOwn(row, alias)) {
        throw missingAliasError(aliasSource, alias, aliases, Object.keys(row));
      }
    }
    return decodeCells(row, declared, rowCtx);
  };
}

/** Decodes rows that arrive as the values of `columns`, in order. When a column name repeats, its last value counts, as in a record built from the row. */
export function valuesDecoder(
  columns: readonly string[],
  decodeCtx: DecodeContext,
  rowCtx: SqlCodecCallContext,
  listDecoder: ListDecoder,
): RowDecoder<readonly unknown[]> {
  const names = [...new Set(columns)];
  const { aliases = names, aliasSource } = decodeCtx;
  const missing = aliases.find((alias) => !columns.includes(alias));
  const readers = aliases.map((alias) =>
    columnReader(alias, columns.lastIndexOf(alias), decodeCtx, rowCtx, listDecoder),
  );

  return (values) => {
    checkAborted(rowCtx, 'decode');
    if (missing !== undefined) throw missingAliasError(aliasSource, missing, aliases, names);
    const cells = blindCast<Cells, 'a list is read at the positions of its values'>(values);
    return decodeCells(cells, readers, rowCtx);
  };
}
