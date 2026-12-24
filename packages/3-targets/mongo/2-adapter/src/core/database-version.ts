import { type Db, MongoServerError } from 'mongodb';

const REFUSAL_CODES = { Unauthorized: 13, CommandNotFound: 59 };

function refusesToSay(error: unknown): boolean {
  return (
    error instanceof MongoServerError &&
    Object.values(REFUSAL_CODES).some((code) => code === error.code)
  );
}

/** The version the server reports, or `undefined` when it refuses to say or answers without one. Any other error is thrown as it is. */
export async function readDatabaseVersionText(db: Db): Promise<string | undefined> {
  try {
    const { version } = await db.command({ buildInfo: 1 });
    return typeof version === 'string' ? version : undefined;
  } catch (error) {
    if (refusesToSay(error)) return undefined;
    throw error;
  }
}
