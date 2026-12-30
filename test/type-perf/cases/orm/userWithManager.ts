import { orm } from '../client';

export async function userWithManager(id: string) {
  return orm.User0.where({ id }).include('manager').include('org').first();
}
