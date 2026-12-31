import type { ExecutionPlan } from './query-plan';
import { queryStatement } from './query-statement';
import type {
  ActivityContext,
  ParamRefMutator,
  RuntimeStatementStats,
  StatementEnded,
} from './runtime-middleware';
import {
  type StatementActivityRun,
  StatementActivityRunImpl,
  type StatementOptions,
} from './statement-activity-run';
import { BodySteps } from './statement-steps';

/**
 * Runs one `query()` statement as an activity. The activity starts on the first `next()`: `activityStarted`, then `body`'s rows, then `activityEnded` and, unless a transaction holds it, `activityFinalized`. Each fires exactly once, whether the body succeeds, throws (`failed`) or the caller stops reading (`stopped`). When the parent no longer accepts work, the first `next()` rejects and no hook runs.
 *
 * @deprecated Use {@link queryStatement}, whose rows an awaited result takes at once.
 */
export function streamStatement<
  TExec extends ExecutionPlan,
  TMutator extends ParamRefMutator,
  TContext extends ActivityContext,
  Row,
>(
  options: StatementOptions<TExec, TMutator, TContext>,
  body: (statement: StatementActivityRun<TExec, TMutator, TContext>) => AsyncIterable<Row>,
): AsyncIterable<Row> {
  return {
    [Symbol.asyncIterator]: () =>
      queryStatement<TExec, TMutator, TContext, Row>({
        begin: () => options,
        open: async (run) => new BodySteps(body(run)),
      })[Symbol.asyncIterator](),
  };
}

/**
 * Runs one `execute()` statement as an activity: `activityStarted`, then `body`, then `activityEnded` and, unless a transaction holds it, `activityFinalized`, each exactly once. When the parent no longer accepts work, it rejects and no hook runs.
 */
export async function executeStatement<
  TExec extends ExecutionPlan,
  TMutator extends ParamRefMutator,
  TContext extends ActivityContext,
>(
  options: StatementOptions<TExec, TMutator, TContext>,
  body: (
    statement: StatementActivityRun<TExec, TMutator, TContext>,
  ) => Promise<RuntimeStatementStats>,
): Promise<RuntimeStatementStats> {
  const statement = new StatementActivityRunImpl(options, 'stats');
  statement.attach();
  let outcome: StatementEnded['outcome'] = 'failed';
  try {
    await statement.start();
    const stats = await body(statement);
    outcome = 'succeeded';
    return stats;
  } finally {
    await statement.end(outcome);
  }
}
