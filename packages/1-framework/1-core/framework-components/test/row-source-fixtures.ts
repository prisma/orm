import type { QueueSkippableRowSource } from '../src/execution/row-source';
import type {
  ActivityContext,
  ParamRefMutator,
  RuntimeMiddleware,
} from '../src/execution/runtime-middleware';
import { StatementRows } from '../src/execution/statement-rows';
import { contextFields, exec, type MockExec } from './statement-fixtures';

export type Row = { readonly id: number };

export const done = { done: true, value: undefined } as const;
export const consumedError = { code: 'RUNTIME.ITERATOR_CONSUMED' };

export interface StatementRowsOptions {
  readonly ids?: readonly number[];
  readonly closeError?: Error;
  /** What the driver fails with after its rows. */
  readonly driverError?: Error;
  /** Middleware supplies the rows instead of the driver, so each row is there without waiting. */
  readonly suppliedByMiddleware?: boolean;
}

export function statementRows({
  ids = [1, 2, 3],
  closeError,
  driverError,
  suppliedByMiddleware,
}: StatementRowsOptions = {}) {
  const trace: string[] = [];
  const middleware: RuntimeMiddleware<MockExec> = {
    name: 'trace',
    ...(suppliedByMiddleware
      ? { intercept: { onQuery: async () => ({ rows: ids.map((id) => ({ id })) }) } }
      : {}),
    async onRow(row) {
      trace.push(`onRow ${row['id']}`);
    },
    async activityEnded(_activity, result) {
      if (result.kind === 'statement' && result.returns === 'rows') {
        trace.push(`ended ${result.outcome} ${result.rowCount}`);
      }
    },
  };
  const driver = (): AsyncIterable<Row> => {
    let index = 0;
    return {
      [Symbol.asyncIterator]: () => ({
        next: async () => {
          const id = ids[index++];
          if (id === undefined && driverError) throw driverError;
          return id === undefined ? done : { done: false, value: { id } };
        },
        return: async () => {
          trace.push('closed');
          if (closeError) throw closeError;
          return done;
        },
      }),
    };
  };
  const rows = new StatementRows<MockExec, ParamRefMutator, ActivityContext, Row>({
    begin: () => {
      trace.push('begin');
      return {
        middleware: [middleware],
        plan: exec,
        context: contextFields(),
        parent: undefined,
      };
    },
    open: (run) => run.openRows(exec, driver, (row) => ({ id: Number(row['id']) })),
    ended: (outcome) => trace.push(`rows ${outcome}`),
    closed: () => trace.push('done'),
  }) satisfies QueueSkippableRowSource<Row>;
  return { rows, trace };
}
