import { orm } from '../client';

export async function renameProjectAndLinkTask(id: string, name: string, taskId: string) {
  return orm.Project0.where({ id }).updateFirst({
    name,
    tasks: (tasks) => tasks.connect([{ id: taskId }]),
  });
}
