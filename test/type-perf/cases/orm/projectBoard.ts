import { orm } from '../client';

export async function projectBoard(projectId: string) {
  return orm.Project0.where({ id: projectId })
    .include('owner', (owner) => owner.select('id', 'name'))
    .include('tasks', (task) =>
      task
        .where((t) => t.status.eq('Open'))
        .orderBy([(t) => t.priority.desc(), (t) => t.createdAt.asc()])
        .limit(50)
        .include('assignee', (assignee) => assignee.select('id', 'email'))
        .include('comments', (comment) => comment.orderBy((c) => c.createdAt.desc()).limit(5)),
    )
    .first();
}
