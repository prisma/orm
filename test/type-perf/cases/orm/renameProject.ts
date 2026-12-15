import { orm } from '../client';

export async function renameProject(id: string, name: string) {
  return orm.Project0.where({ id }).select('id', 'name').updateFirst({ name });
}
