import { db } from '#db';
import { sql } from '../client';

export async function archiveProject(id: string) {
  const plan = sql.Project0.update({ status: 'Archived' })
    .where((f, fns) => fns.eq(f.id, id))
    .returning('id', 'status')
    .build();
  return db.query(plan);
}
