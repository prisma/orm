import { optionalFilters } from '@prisma/orm-postgres/orm-client';
import { orm } from '../client';

export async function optionalFiltersHelper(
  projectId: string,
  input: { title?: string; assigneeId?: string; priority?: number },
) {
  const { title, assigneeId, priority } = input;
  return orm.Task0.where({ projectId })
    .with(optionalFilters({ title, assigneeId, priority }))
    .all();
}
