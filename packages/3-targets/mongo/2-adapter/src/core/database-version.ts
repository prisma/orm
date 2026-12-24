import { type Db, MongoServerError } from 'mongodb';

/** What a server answers any command with while it shuts down or changes its primary. The driver knows these codes too, but publishes no way to ask it. */
const STATE_CHANGE_CODES = {
  ShutdownInProgress: 91,
  PrimarySteppedDown: 189,
  NotWritablePrimary: 10107,
  InterruptedAtShutdown: 11600,
  InterruptedDueToReplStateChange: 11602,
  NotPrimaryNoSecondaryOk: 13435,
  NotPrimaryOrSecondary: 13436,
};

function answersLater(error: MongoServerError): boolean {
  return (
    error.hasErrorLabel('RetryableError') ||
    Object.values(STATE_CHANGE_CODES).some((code) => code === error.code)
  );
}

/** The version the server reports, or `undefined` when it refuses to say or answers without one. A connection that fails, or a server that cannot answer right now, throws. */
export async function readDatabaseVersionText(db: Db): Promise<string | undefined> {
  try {
    const { version } = await db.command({ buildInfo: 1 });
    return typeof version === 'string' ? version : undefined;
  } catch (error) {
    if (error instanceof MongoServerError && !answersLater(error)) return undefined;
    throw error;
  }
}
