import { orm } from '../client';

export async function userById(id: string) {
  return orm.User0.first({ id });
}
