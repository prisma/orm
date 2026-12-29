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
  SyncCodecImpl,
} from '@internal/sql-relational-core/ast';
import {
  type ColumnNames,
  isSharedColumns,
  readsDirectly,
} from '@internal/sql-relational-core/family-wiring';
import { isArrayEqual } from '@internal/utils/array-equal';
import { blindCast } from '@internal/utils/casts';
import { isInvariantError } from '@internal/utils/invariant-error';
import { isThenable } from '@internal/utils/promise';
import { isStructuredError } from '@internal/utils/structured-error';
import type { NonExhaustive } from '@internal/utils/types';
import { handleRejections } from './handle-rejections';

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

interface ColumnBase {
  readonly alias: string;
  /** The key of the column's value in the decoded row. */
  readonly name: string;
  readonly cell: string | number;
}

interface CodecColumn<C extends Codec> extends ColumnBase {
  readonly codec: C;
  readonly ref: ColumnRef | undefined;
}

type Column =
  | (ColumnBase & { readonly kind: 'unchanged' })
  | (ColumnBase & { readonly kind: 'include' })
  | (CodecColumn<SyncCodecImpl> & { readonly kind: 'direct' })
  | WaitingColumn;

/** A list always waits, because the `ListDecoder` that takes it apart awaits each element. */
type WaitingColumn = CodecColumn<Codec> & { readonly kind: 'waits' | 'list' };

/** Reads one row, without a promise unless a column has to wait. */
export type RowDecoder<Source> = (row: Source) => DecodedRow | Promise<DecodedRow>;

/** How one column is read. It holds nothing of the call that reads it, because queries may share it. */
function describeColumn(
  alias: string,
  name: string,
  cell: string | number,
  decodeCtx: DecodeContext,
): Column {
  if (decodeCtx.includeAliases.has(alias)) return { kind: 'include', alias, name, cell };
  const codec = decodeCtx.codecs.get(alias);
  if (!codec) return { kind: 'unchanged', alias, name, cell };
  const ref = decodeCtx.columnRefs.get(alias);
  if (decodeCtx.manyAliases.has(alias)) return { kind: 'list', alias, name, cell, codec, ref };
  return readsDirectly(codec)
    ? { kind: 'direct', alias, name, cell, codec, ref }
    : { kind: 'waits', alias, name, cell, codec, ref };
}

function describeColumns(
  aliases: readonly string[],
  cellOf: (alias: string) => string | number,
  decodeCtx: DecodeContext,
  names: ColumnNames | undefined,
): readonly Column[] {
  return aliases.map((alias) =>
    describeColumn(alias, names?.[alias] ?? alias, cellOf(alias), decodeCtx),
  );
}

/** A column in one call, with the context that its codec gets there. */
interface CallColumn<C extends Column = Column> {
  readonly column: C;
  readonly ctx: SqlCodecCallContext;
}

/**
 * The columns with a context for each, made anew for each call as ADR 207 promises, because a codec may keep something by it. The context names the column when the cell comes from a single one, as `wrapDecodeFailure` does; aggregates and computed projections get one without a column.
 */
function columnsOfCall(
  columns: readonly Column[],
  { signal }: SqlCodecCallContext,
): readonly CallColumn[] {
  const noColumnCtx: SqlCodecCallContext = signal === undefined ? {} : { signal };
  return columns.map((column) => {
    const ref = 'ref' in column ? column.ref : undefined;
    const ctx =
      ref === undefined
        ? noColumnCtx
        : { ...noColumnCtx, column: { table: ref.table, name: ref.column } };
    return { column, ctx };
  });
}

/**
 * Structured envelopes (any dotted `code`, per `isStructuredError`) thrown by a codec are stable by construction and pass through unchanged; every other failure is wrapped in `RUNTIME.DECODE_FAILED`. Symmetric with the encode side.
 */
function decodeFailure(
  error: unknown,
  { alias, ref, codec }: CodecColumn<Codec>,
  wireValue: unknown,
): never {
  if (isStructuredError(error)) throw error;
  wrapDecodeFailure(error, alias, ref, codec, wireValue);
}

function decodeDirectly(
  column: CodecColumn<SyncCodecImpl>,
  wireValue: unknown,
  ctx: SqlCodecCallContext,
): unknown {
  try {
    return column.codec.fromWireSync(wireValue, ctx);
  } catch (error) {
    decodeFailure(error, column, wireValue);
  }
}

async function decodeWaiting(
  column: CodecColumn<Codec>,
  wireValue: unknown,
  ctx: SqlCodecCallContext,
): Promise<unknown> {
  try {
    return await column.codec.fromWire(wireValue, ctx);
  } catch (error) {
    decodeFailure(error, column, wireValue);
  }
}

/** An element's failure names the element, and a failure to take the list apart names the whole value. */
async function decodeList(
  column: CodecColumn<Codec>,
  wireValue: unknown,
  ctx: SqlCodecCallContext,
  listDecoder: ListDecoder,
): Promise<unknown> {
  const decodeElement = async (element: unknown): Promise<unknown> =>
    element === null || element === undefined ? null : decodeWaiting(column, element, ctx);
  try {
    return await listDecoder(wireValue, decodeElement);
  } catch (error) {
    decodeFailure(error, column, wireValue);
  }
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
 * Reads the cells of one row, column by column. Every value that needs no waiting is read first and the columns that wait are started after it: a direct codec that throws would otherwise leave a promise behind that nobody handles. The columns that wait run concurrently, and an abort ends the wait with `RUNTIME.ABORTED` (`{ phase: 'decode' }`) even when a codec ignores the signal; such a codec finishes in the background. Includes are read last, so that a codec's failure is reported before a malformed include.
 */
function decodeCells(
  cells: Cells,
  columns: readonly CallColumn[],
  signal: AbortSignal | undefined,
  listDecoder: ListDecoder,
): DecodedRow | Promise<DecodedRow> {
  const decoded: DecodedRow = {};
  let waiting: CallColumn<WaitingColumn>[] | undefined;
  let includes: ColumnBase[] | undefined;
  for (const { column, ctx } of columns) {
    const { name, kind } = column;
    const wireValue = cells[column.cell];
    // Every name is set here, so that the row's keys keep the order of its columns.
    if (kind === 'include') {
      decoded[name] = undefined;
      includes ??= [];
      includes.push(column);
    } else if (wireValue === null || kind === 'unchanged') {
      decoded[name] = wireValue;
    } else if (kind === 'direct') {
      decoded[name] = decodeDirectly(column, wireValue, ctx);
    } else {
      decoded[name] = undefined;
      waiting ??= [];
      waiting.push({ column, ctx });
    }
  }
  if (signal !== undefined) checkAborted({ signal }, 'decode');
  if (waiting !== undefined) {
    return decodeWaitingCells(cells, decoded, waiting, includes, signal, listDecoder);
  }
  return decodeIncludes(cells, decoded, includes);
}

function decodeIncludes(
  cells: Cells,
  decoded: DecodedRow,
  includes: readonly ColumnBase[] | undefined,
): DecodedRow {
  if (includes === undefined) return decoded;
  for (const { alias, name, cell } of includes) {
    decoded[name] = decodeIncludeAggregate(alias, cells[cell]);
  }
  return decoded;
}

async function decodeWaitingCells(
  cells: Cells,
  decoded: DecodedRow,
  waiting: readonly CallColumn<WaitingColumn>[],
  includes: readonly ColumnBase[] | undefined,
  signal: AbortSignal | undefined,
  listDecoder: ListDecoder,
): Promise<DecodedRow> {
  const work = Promise.all(
    waiting.map(({ column, ctx }) =>
      column.kind === 'list'
        ? decodeList(column, cells[column.cell], ctx, listDecoder)
        : decodeWaiting(column, cells[column.cell], ctx),
    ),
  );
  const settled = await raceAgainstAbort(work, signal, 'decode');
  waiting.forEach(({ column }, index) => {
    decoded[column.name] = settled[index];
  });
  return decodeIncludes(cells, decoded, includes);
}

/** Awaits the values that a query reads from a row that a middleware supplied, which may be promises. A promise in a list column is awaited when the list is read. A row that lacks a column is returned as it is, for the decoder to report. */
export async function awaitRowValues(
  row: Readonly<Record<string, unknown>>,
  { aliases = Object.keys(row), manyAliases }: DecodeContext,
  { signal }: SqlCodecCallContext,
): Promise<Readonly<Record<string, unknown>>> {
  const values = aliases.map((alias) => row[alias]);
  handleRejections(values);
  handleRejections(aliases.flatMap((alias) => (manyAliases.has(alias) ? row[alias] : [])));
  if (!values.some(isThenable) || !aliases.every((alias) => Object.hasOwn(row, alias))) return row;
  const settled = await raceAgainstAbort(Promise.all(values), signal, 'decode');
  return Object.fromEntries(aliases.map((alias, index) => [alias, settled[index]]));
}

/** The names for the decoder to use itself, when it knows every column beforehand and each has one. */
function namesInDecoder(
  aliases: readonly string[] | undefined,
  names: ColumnNames | undefined,
): ColumnNames | undefined {
  return names !== undefined && aliases?.every((alias) => Object.hasOwn(names, alias)) === true
    ? names
    : undefined;
}

/** `decode`, followed by a copy of the row that has only the columns with a name. */
function renamedAfter<Source>(decode: RowDecoder<Source>, names: ColumnNames): RowDecoder<Source> {
  const rename = (row: DecodedRow): DecodedRow => {
    const renamed: DecodedRow = {};
    for (const alias of Object.keys(row)) {
      const name = Object.hasOwn(names, alias) ? names[alias] : undefined;
      if (name !== undefined) renamed[name] = row[alias];
    }
    return renamed;
  };
  return (row) => {
    const decoded = decode(row);
    return isThenable(decoded) ? decoded.then(rename) : rename(decoded);
  };
}

/** Decodes rows that arrive as records, keyed by column name. */
export function recordDecoder(
  decodeCtx: DecodeContext,
  rowCtx: SqlCodecCallContext,
  listDecoder: ListDecoder,
  names?: ColumnNames,
): RowDecoder<Readonly<Record<string, unknown>>> {
  const { aliases, aliasSource } = decodeCtx;
  const inDecoder = namesInDecoder(aliases, names);
  const describe = (columns: readonly string[]) =>
    columnsOfCall(
      describeColumns(columns, (column) => column, decodeCtx, inDecoder),
      rowCtx,
    );
  let declared: readonly CallColumn[] | undefined;

  const decode: RowDecoder<Readonly<Record<string, unknown>>> = (row) => {
    checkAborted(rowCtx, 'decode');
    for (const alias of aliases ?? []) {
      if (!Object.hasOwn(row, alias)) {
        throw missingAliasError(aliasSource, alias, aliases ?? [], Object.keys(row));
      }
    }
    if (aliases !== undefined) declared ??= describe(aliases);
    const columns = declared ?? describe(Object.keys(row));
    return decodeCells(row, columns, rowCtx.signal, listDecoder);
  };
  return names === inDecoder || names === undefined ? decode : renamedAfter(decode, names);
}

/** The record that a driver would build from the values of `columns`. When a name repeats, its last value counts. */
export function recordOf(
  columns: readonly string[],
  values: readonly unknown[],
): Record<string, unknown> {
  const record: Record<string, unknown> = {};
  columns.forEach((column, index) => {
    const value = values[index];
    // Assigning it would set the prototype of the record, and the column would be missing.
    if (column === '__proto__') {
      Object.defineProperty(record, column, {
        value,
        configurable: true,
        enumerable: true,
        writable: true,
      });
    } else record[column] = value;
  });
  return record;
}

/** How the rows of one answer are read, whatever call they belong to. */
interface ValuesLayout {
  /** The columns of the answer. */
  readonly answered: readonly string[];
  readonly names: ColumnNames | undefined;
  /** Whether {@link names} still have to be given after the decoding. */
  readonly renamedAfter: boolean;
  readonly columns: readonly Column[];
  readonly missing: { readonly alias: string; readonly expected: readonly string[] } | undefined;
  readonly aliasSource: DecodeContext['aliasSource'];
}

function valuesLayout(
  answered: readonly string[],
  decodeCtx: DecodeContext,
  names: ColumnNames | undefined,
): ValuesLayout {
  const { aliases = [...new Set(answered)], aliasSource } = decodeCtx;
  const inDecoder = namesInDecoder(aliases, names);
  let missing: string | undefined;
  const position = (alias: string): number => {
    const index = answered.lastIndexOf(alias);
    if (index === -1) missing ??= alias;
    return index;
  };
  const columns = describeColumns(aliases, position, decodeCtx, inDecoder);
  return {
    answered,
    names,
    renamedAfter: names !== inDecoder,
    columns,
    missing: missing === undefined ? undefined : { alias: missing, expected: aliases },
    aliasSource,
  };
}

function layoutDecoder(
  layout: ValuesLayout,
  rowCtx: SqlCodecCallContext,
  listDecoder: ListDecoder,
): RowDecoder<readonly unknown[]> {
  const { answered, names, missing, aliasSource } = layout;
  const columns = columnsOfCall(layout.columns, rowCtx);
  const decode: RowDecoder<readonly unknown[]> = (values) => {
    checkAborted(rowCtx, 'decode');
    if (missing !== undefined) {
      const present = [...new Set(answered)];
      throw missingAliasError(aliasSource, missing.alias, missing.expected, present);
    }
    const cells = blindCast<Cells, 'a list is read at the positions of its values'>(values);
    return decodeCells(cells, columns, rowCtx.signal, listDecoder);
  };
  return names !== undefined && layout.renamedAfter ? renamedAfter(decode, names) : decode;
}

/** Decodes rows that arrive as the values of `columns`, in order. When a column name repeats, its last value counts, as in a record built from the row. */
export function valuesDecoder(
  columns: readonly string[],
  decodeCtx: DecodeContext,
  rowCtx: SqlCodecCallContext,
  listDecoder: ListDecoder,
  names?: ColumnNames,
): RowDecoder<readonly unknown[]> {
  return layoutDecoder(valuesLayout(columns, decodeCtx, names), rowCtx, listDecoder);
}

/** How one runtime decodes rows. What the contract decides for a list of columns that queries share is worked out once. */
export class RowDecoding {
  readonly #codecs: ContractCodecRegistry | undefined;
  readonly #contexts = new WeakMap<ReadonlyArray<ProjectionItem>, DecodeContext>();
  /** The last layout of each context in `#contexts`. */
  readonly #layouts = new WeakMap<DecodeContext, ValuesLayout | null>();

  constructor(codecs: ContractCodecRegistry | undefined) {
    this.#codecs = codecs;
  }

  contextOf(ast: AnyQueryAst): DecodeContext {
    const columns = ast.kind === 'raw-query' ? undefined : projectionListFromAst(ast);
    if (columns === undefined || !isSharedColumns(columns)) {
      return buildDecodeContext(ast, this.#codecs);
    }
    let context = this.#contexts.get(columns);
    if (context === undefined) {
      context = buildDecodeContext(ast, this.#codecs);
      this.#contexts.set(columns, context);
      this.#layouts.set(context, null);
    }
    return context;
  }

  /** {@link valuesDecoder}. For a context that is kept, it works out where each column is only when the answer has other columns than the last one, or the caller other names. */
  valuesDecoder(
    columns: readonly string[],
    context: DecodeContext,
    rowCtx: SqlCodecCallContext,
    listDecoder: ListDecoder,
    names: ColumnNames | undefined,
  ): RowDecoder<readonly unknown[]> {
    return layoutDecoder(this.#layoutOf(columns, context, names), rowCtx, listDecoder);
  }

  #layoutOf(
    columns: readonly string[],
    context: DecodeContext,
    names: ColumnNames | undefined,
  ): ValuesLayout {
    const last = this.#layouts.get(context);
    if (last && last.names === names && isArrayEqual(last.answered, columns)) return last;
    const layout = valuesLayout(columns, context, names);
    if (last !== undefined) this.#layouts.set(context, layout);
    return layout;
  }
}
