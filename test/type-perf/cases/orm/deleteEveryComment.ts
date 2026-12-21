import { all } from '@prisma/orm-postgres/orm-client';
import { orm } from '../client';

export async function deleteEveryComment() {
  return orm.Comment0.where(all()).deleteAll();
}
