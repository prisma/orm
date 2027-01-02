import type { Db } from 'mongodb';

/** The version the server reports, or `undefined` when it answers without one. */
export async function readDatabaseVersionText(db: Db): Promise<string | undefined> {
  const { version } = await db.command({ buildInfo: 1 });
  return typeof version === 'string' ? version : undefined;
}
