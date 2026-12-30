import { orm } from '../client';

export async function deleteTaskComments(taskId: string) {
  return orm.Comment0.where({ taskId }).deleteAll().toArray();
}
