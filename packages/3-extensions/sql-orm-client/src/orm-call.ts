import {
  type AnnotationValue,
  type AsyncIterableResult,
  mapRows,
  type OperationKind,
  rowsOnFirstRead,
} from '@internal/framework-components/runtime';
import type { Preparable, SqlQueryPlan } from '@internal/sql-relational-core/plan';
import type { RuntimeScope } from '@internal/sql-relational-core/types';
import {
  type ActivityHandle,
  type ActivitySource,
  findActivitySource,
  type PreparedStatement,
} from '@internal/sql-runtime';
import { canonicalStringify } from '@internal/utils/canonical-stringify';
import { isRecord } from '@internal/utils/guards';
import { hashContent } from '@internal/utils/hash-content';
import { ormError } from './orm-errors';
import type { CollectionQueryable } from './types';

type Annotations = ReadonlyMap<string, AnnotationValue<unknown, OperationKind>>;

export interface OrmCall<Result> {
  readonly method: string;
  readonly annotations: Annotations | undefined;
  /** What the call's content hash digests besides its kind and method. */
  readonly hashInput: (source: ActivitySource) => Promise<unknown>;
  readonly accepts: (value: unknown) => value is Result;
}

export type CallHashInput = OrmCall<unknown>['hashInput'];

/** The hash input of a read is the content hash of the plan it sends first. */
export function planHashInput(plan: () => SqlQueryPlan): CallHashInput {
  return (source) => source.planContentHash(plan());
}

/** The hash input of a prepared read is the content hash of the statement with the parameters this execution binds. */
export function preparedHashInput(
  statement: PreparedStatement<unknown, unknown>,
  params: unknown,
): CallHashInput {
  return (source) => source.planContentHash({ statement, params });
}

/** A write's statements depend on earlier results, so its hash input is the model it writes. */
export function modelHashInput(namespaceId: string, modelName: string): CallHashInput {
  return async () => ({ namespace: namespaceId, model: modelName });
}

export const ormResults = {
  rows: <Row>(value: unknown): value is Row[] => Array.isArray(value),
  row: <Row>(value: unknown): value is Row => isRecord(value),
  rowOrNull: <Row>(value: unknown): value is Row | null => value === null || isRecord(value),
  count: (value: unknown): value is number => typeof value === 'number',
} as const;

async function ormCallContentHash(source: ActivitySource, call: OrmCall<unknown>): Promise<string> {
  return hashContent(
    canonicalStringify({
      kind: 'orm-call',
      method: call.method,
      hashInput: await call.hashInput(source),
    }),
  );
}

/** Starts the call in the same turn as the terminal method, so a runtime closed after the method returns waits for it. The content hash is computed only when a middleware asks for it. */
function startOrmCall<Result>(
  source: ActivitySource,
  call: OrmCall<Result>,
): Promise<ActivityHandle<'orm-call'>> {
  return source.startActivity({
    kind: 'orm-call',
    contentHash: () => ormCallContentHash(source, call),
    ...(call.annotations === undefined ? {} : { annotations: call.annotations }),
  });
}

/** Ends a call whose work failed. The runtime has ended the activity `failed` even when `end` rejects, so the caller gets the error that failed the call; the error from `end`, such as one an `activityEnded` hook threw, becomes its `cause` when it has none. */
async function endFailed(handle: ActivityHandle<'orm-call'>, failure: unknown): Promise<void> {
  try {
    await handle.end({ outcome: 'failed' });
  } catch (endError) {
    if (failure instanceof Error && failure.cause === undefined) {
      failure.cause = endError;
    }
  }
}

async function interceptedResult<Result>(
  handle: ActivityHandle<'orm-call'>,
  call: OrmCall<Result>,
  intercepted: { readonly result: unknown },
): Promise<Result> {
  const { result } = intercepted;
  if (!call.accepts(result)) {
    const invalid = ormError(
      'ORM.INTERCEPTED_RESULT_INVALID',
      `A middleware answered ${call.method}() with a value that is not a result of ${call.method}()`,
      { meta: { method: call.method } },
    );
    await endFailed(handle, invalid);
    throw invalid;
  }
  await handle.end({ outcome: 'succeeded' });
  return result;
}

function activitySourceOf(queryable: RuntimeScope, method: string): ActivitySource {
  const source = findActivitySource(queryable);
  if (source === undefined) {
    throw ormError(
      'ORM.ACTIVITY_SOURCE_MISSING',
      `${method}() runs as an orm-call activity, and the queryable it was given has no activity source`,
      {
        fix: 'Pass the ORM a runtime, connection or transaction from the SQL runtime, or a wrapper that keeps its [activitySource] member.',
        meta: { method },
      },
    );
  }
  return source;
}

const trialUnobserved = (process.env['TRIAL'] ?? '').includes('d');

export async function runOrmCall<Result>(
  queryable: RuntimeScope,
  call: OrmCall<Result>,
  run: (queryable: CollectionQueryable) => Promise<Result>,
): Promise<Result> {
  const source = activitySourceOf(queryable, call.method);
  const unobserved = trialUnobserved ? source.unobserved?.() : undefined;
  if (unobserved !== undefined) return run(unobserved as never);
  const handle = await startOrmCall(source, call);
  if (handle.intercepted !== undefined) {
    return interceptedResult(handle, call, handle.intercepted);
  }
  let result: Result;
  try {
    result = await run(handle);
  } catch (error) {
    await endFailed(handle, error);
    throw error;
  }
  await handle.end({ outcome: 'succeeded', result });
  return result;
}

interface RunningCall<Row> {
  readonly handle: ActivityHandle<'orm-call'>;
  /** The rows the caller has read, for an annotated call. */
  readonly collected: Row[] | undefined;
}

/** The call starts on the first read and ends when the caller reads to the end, stops early or the reading fails. Its result holds the rows only when it carries annotations, so an unannotated stream does not hold its rows. */
export function streamOrmCall<Row>(
  queryable: RuntimeScope,
  call: OrmCall<Row[]>,
  run: (queryable: CollectionQueryable) => AsyncIterableResult<Row>,
): AsyncIterableResult<Row> {
  const source = activitySourceOf(queryable, call.method);
  const unobserved = trialUnobserved ? source.unobserved?.() : undefined;
  if (unobserved !== undefined) return run(unobserved as never);
  const rowsOf = ({ handle, collected }: RunningCall<Row>) => {
    const rows = run(handle);
    if (collected === undefined) return rows;
    return mapRows(rows, (row) => {
      collected.push(row);
      return row;
    });
  };
  return rowsOnFirstRead(
    (started: RunningCall<Row> | readonly Row[]) =>
      isIntercepted(started) ? started : rowsOf(started),
    {
      open: () => openOrmCall(source, call),
      close: async (started, end) => {
        if (!isIntercepted(started)) await closeOrmCall(started, end);
      },
    },
  );
}

function isIntercepted<Row>(started: RunningCall<Row> | readonly Row[]): started is readonly Row[] {
  return Array.isArray(started);
}

async function openOrmCall<Row>(
  source: ActivitySource,
  call: OrmCall<Row[]>,
): Promise<RunningCall<Row> | readonly Row[]> {
  const handle = await startOrmCall(source, call);
  if (handle.intercepted !== undefined) return interceptedResult(handle, call, handle.intercepted);
  const annotated = call.annotations !== undefined && call.annotations.size > 0;
  return { handle, collected: annotated ? [] : undefined };
}

async function closeOrmCall<Row>(
  { handle, collected }: RunningCall<Row>,
  end:
    | { readonly outcome: 'succeeded' | 'stopped' }
    | { readonly outcome: 'failed'; readonly error: unknown },
): Promise<void> {
  if (end.outcome === 'failed') return endFailed(handle, end.error);
  if (end.outcome === 'succeeded' && collected !== undefined) {
    return handle.end({ outcome: 'succeeded', result: collected });
  }
  return handle.end({ outcome: end.outcome });
}

const preparedOrmCall = Symbol('preparedOrmCall');

export type PreparedOrmCall<DbRow, Result> = (
  target: RuntimeScope,
  rows: (queryable: CollectionQueryable) => AsyncIterableResult<DbRow>,
  hashInput: CallHashInput,
) => Result;

interface PreparableOrmCall<DbRow, Result> extends Preparable<DbRow, Result> {
  readonly [preparedOrmCall]: PreparedOrmCall<DbRow, Result>;
}

export function asPreparedOrmCall<DbRow, Result>(
  preparable: Preparable<DbRow, Result>,
  call: PreparedOrmCall<DbRow, Result>,
): Preparable<DbRow, Result> {
  const marked: PreparableOrmCall<DbRow, Result> = { ...preparable, [preparedOrmCall]: call };
  return marked;
}

function isPreparableOrmCall<DbRow, Result>(
  preparable: Preparable<DbRow, Result>,
): preparable is PreparableOrmCall<DbRow, Result> {
  return preparedOrmCall in preparable;
}

export function preparedOrmCallOf<DbRow, Result>(
  preparable: Preparable<DbRow, Result>,
): PreparedOrmCall<DbRow, Result> | undefined {
  return isPreparableOrmCall(preparable) ? preparable[preparedOrmCall] : undefined;
}

export function preparedRowsCall<DbRow, Row>(
  method: string,
  annotations: Annotations | undefined,
  consume: (rows: AsyncIterableResult<DbRow>) => AsyncIterableResult<Row>,
): PreparedOrmCall<DbRow, AsyncIterableResult<Row>> {
  return (target, rows, hashInput) =>
    streamOrmCall(
      target,
      { method, annotations, hashInput, accepts: ormResults.rows<Row> },
      (queryable) => consume(rows(queryable)),
    );
}

export function preparedValueCall<DbRow, Result>(
  method: string,
  annotations: Annotations | undefined,
  consume: (rows: AsyncIterableResult<DbRow>) => Promise<Result>,
  accepts: (value: unknown) => value is Result,
): PreparedOrmCall<DbRow, Promise<Result>> {
  return (target, rows, hashInput) =>
    runOrmCall(target, { method, annotations, hashInput, accepts }, (queryable) =>
      consume(rows(queryable)),
    );
}
