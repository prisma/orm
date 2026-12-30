import { orm } from '../client';

export async function taskCounts() {
  const total = await orm.Task0.aggregate((aggregate) => ({ total: aggregate.count() }));
  const byStatus = await orm.Task0.groupBy('status')
    .having((having) => having.count().gte(1))
    .aggregate((aggregate) => ({ tasks: aggregate.count() }));
  return { total, byStatus };
}
