import type {
  AsyncIterableResult,
  RuntimeStatementStats,
} from '@internal/framework-components/runtime';
import type { MongoQueryPlan } from './query-plan';

export interface MongoQueryExecutor {
  /** An executor that wraps the Prisma runtime must pass on the same `plan` object: with a copy, the ORM's `upsert` is not sent again after a duplicate-key error. */
  query<Row>(plan: MongoQueryPlan<Row>): AsyncIterableResult<Row>;
  execute(plan: MongoQueryPlan): Promise<RuntimeStatementStats>;
}
