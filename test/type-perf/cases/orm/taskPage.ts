import { orm } from '../client';

export async function taskPage(after: string) {
  return orm.Task0.orderBy((task) => task.createdAt.asc())
    .cursor({ id: after })
    .limit(10)
    .all();
}
