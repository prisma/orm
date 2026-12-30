import { orm } from '../client';

export async function searchUsers(term: string) {
  return orm.User0.where((user) => user.email.ilike(`%${term}%`))
    .select('id', 'email', 'name')
    .all();
}
