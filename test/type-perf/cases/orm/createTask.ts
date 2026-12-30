import { orm } from '../client';

export async function createTask(projectId: string, title: string, tagIds: readonly string[]) {
  return orm.Task0.create({
    title,
    projectId,
    tags: (tags) => tags.create(tagIds.map((tagId) => ({ tagId }))),
  });
}
