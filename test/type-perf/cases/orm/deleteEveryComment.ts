import { orm } from '../client';

export async function deleteEveryComment() {
  return orm.Comment0.everyRow().deleteAll();
}
