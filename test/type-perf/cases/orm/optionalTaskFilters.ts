import { orm } from '../client';

export async function optionalTaskFilters(
  projectId: string,
  input: { title?: string; assigneeId?: string; search?: string },
) {
  const { title, assigneeId, search } = input;
  return orm.Task0.where({ projectId })
    .with((tasks) => title !== undefined && tasks.where({ title }))
    .with((tasks) => assigneeId !== undefined && tasks.where({ assigneeId }))
    .with((tasks) => search && tasks.where((task) => task.title.ilike(`%${search}%`)))
    .all();
}
