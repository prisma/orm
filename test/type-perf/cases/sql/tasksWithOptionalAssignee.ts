import { db } from '#db';
import { sql } from '../client';

export async function tasksWithOptionalAssignee() {
  const plan = sql.Task0.outerLeftJoin(sql.User0, (f, fns) =>
    fns.eq(f.Task0.assigneeId, f.User0.id),
  )
    .select((f) => ({ id: f.Task0.id, email: f.User0.email }))
    .limit(5)
    .build();
  return db.query(plan);
}
