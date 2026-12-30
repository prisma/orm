import { orm } from '../client';

export async function projectTaskCount(id: string) {
  return orm.Project0.include('tasks', (tasks) => tasks.count()).first({ id });
}
