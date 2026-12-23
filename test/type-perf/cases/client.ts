import { db } from '#db';

export const orm = db.orm.public;
export const sql = db.sql.public;

export async function firstWrites(label: string, taskId: string) {
  await orm.Tag0.create({ label, tasks: (tasks) => tasks.create([{ taskId }]) });
  return db.query(sql.Tag0.insert([{ label }]).build());
}
