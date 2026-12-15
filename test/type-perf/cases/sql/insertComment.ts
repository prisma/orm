import { db } from '#db';
import { sql } from '../client';

export async function insertComment(taskId: string, authorId: string, body: string) {
  const plan = sql.Comment0.insert([{ taskId, authorId, body }])
    .returning('id', 'createdAt')
    .build();
  const rows = await db.query(plan);
  return rows[0] ?? null;
}
