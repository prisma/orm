import { db } from '#db';
import { sql } from '../client';

export async function openTasksWithAssignee(projectId: string) {
  const plan = sql.Task0.innerJoin(sql.User0, (f, fns) => fns.eq(f.Task0.assigneeId, f.User0.id))
    .select((f) => ({
      taskId: f.Task0.id,
      title: f.Task0.title,
      priority: f.Task0.priority,
      assigneeEmail: f.User0.email,
    }))
    .where((f, fns) =>
      fns.and(fns.eq(f.Task0.projectId, projectId), fns.eq(f.Task0.status, 'Open')),
    )
    .orderBy((f) => f.Task0.priority, { direction: 'desc' })
    .limit(50)
    .build();
  return db.query(plan);
}
