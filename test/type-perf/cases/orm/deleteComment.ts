import { orm } from '../client';

export async function deleteComment(id: string) {
  return orm.Comment0.where({ id }).deleteFirst();
}
