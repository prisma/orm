import { type Db, MongoServerError } from 'mongodb';

const BUILD_INFO_REFUSED_CODES = { Unauthorized: 13, CommandNotFound: 59 };

function isBuildInfoRefused(error: unknown): boolean {
  return (
    error instanceof MongoServerError &&
    Object.values(BUILD_INFO_REFUSED_CODES).some((code) => code === error.code)
  );
}

/** The version the server reports, or `undefined` when it refuses the `buildInfo` command or answers without one. Any other error is thrown as it is. */
export async function readDatabaseVersionText(db: Db): Promise<string | undefined> {
  try {
    const { version } = await db.command({ buildInfo: 1 });
    return typeof version === 'string' ? version : undefined;
  } catch (error) {
    if (isBuildInfoRefused(error)) return undefined;
    throw error;
  }
}
