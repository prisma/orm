import type { Db } from 'mongodb';

function refusedByServer(error: unknown): boolean {
  return error instanceof Error && error.name === 'MongoServerError';
}

/** The version the server reports, or `undefined` when it refuses to say or answers without one. A connection that fails throws. */
export async function readDatabaseVersionText(db: Db): Promise<string | undefined> {
  try {
    const { version } = await db.command({ buildInfo: 1 });
    return typeof version === 'string' ? version : undefined;
  } catch (error) {
    if (refusedByServer(error)) return undefined;
    throw error;
  }
}
