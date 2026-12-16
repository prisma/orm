import { orm } from '../client';

export async function reprioritizeTasks(projectId: string) {
  return orm.Task0.where({ projectId }).updateAll({ priority: 1 }).toArray();
}
