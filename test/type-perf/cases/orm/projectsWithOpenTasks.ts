import { orm } from '../client';

export async function projectsWithOpenTasks() {
  return orm.Project0.where((project) => project.tasks.some((task) => task.status.eq('Open')))
    .select('id', 'name')
    .all();
}
