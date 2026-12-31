import { describe, expect, it } from 'vitest';
import { queryStatement } from '../src/execution/query-statement';
import { executeStatement } from '../src/execution/run-with-middleware';
import type {
  ActivityContext,
  ParamRefMutator,
  RuntimeMiddleware,
} from '../src/execution/runtime-middleware';
import { contextFields, exec, type MockExec } from './statement-fixtures';

const middlewares: ReadonlyArray<readonly [string, ReadonlyArray<RuntimeMiddleware<MockExec>>]> = [
  ['no middleware', []],
  [
    'middleware that supplies no answer',
    [
      {
        name: 'passes',
        async activityStarted() {},
        intercept: { onQuery: async () => undefined, onExecute: async () => undefined },
      },
    ],
  ],
];

describe.each(middlewares)('with %s', (_name, middleware) => {
  const options = () => ({ middleware, plan: exec, context: contextFields(), parent: undefined });

  function setup() {
    const sent: string[] = [];
    const query = () =>
      queryStatement<MockExec, ParamRefMutator, ActivityContext, unknown>({
        begin: options,
        open: (run) =>
          run.openRows(
            exec,
            async function* () {
              sent.push('query');
              yield {};
            },
            (row) => row,
          ),
      })
        [Symbol.asyncIterator]()
        .next();
    const execute = () =>
      executeStatement(options(), (run) =>
        run.runExecute(exec, async () => {
          sent.push('execute');
          return { affectedRows: 0 };
        }),
      );
    return { sent, query, execute };
  }

  it('sends statements that start together in the order they start', async () => {
    const first = setup();
    await Promise.all([first.query(), first.execute()]);
    const second = setup();
    await Promise.all([second.execute(), second.query()]);

    expect([first.sent, second.sent]).toEqual([
      ['query', 'execute'],
      ['execute', 'query'],
    ]);
  });
});
