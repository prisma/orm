import { and, not, or } from '@prisma/orm-postgres/orm-client';
import { orm } from '../client';

export async function busyUsers(domain: string) {
  return orm.User0.where((user) =>
    and(
      or(user.role.eq('Admin'), user.email.ilike(`%@${domain}`)),
      not(user.tasks.none((task) => task.status.eq('InProgress'))),
    ),
  )
    .select('id', 'email', 'role')
    .orderBy([(user) => user.role.asc(), (user) => user.createdAt.desc()])
    .limit(20)
    .all();
}
