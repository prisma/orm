import type { ControlDriverInstance } from '@internal/framework-components/control';
import type { MongoControlDriverInstance } from '@internal/mongo-lowering';
import type { Db } from 'mongodb';
import { describeReceivedValue, mongoAdapterError } from '../errors';

/** A control driver the MongoDB adapter accepts: `isMongoControlDriver` narrows to it. */
export interface MongoControlDriverWithDb extends MongoControlDriverInstance {
  readonly db: Db;
}

export function isMongoControlDriver(
  driver: ControlDriverInstance<'mongo', string>,
): driver is MongoControlDriverWithDb {
  return (
    driver.familyId === 'mongo' &&
    driver.targetId === 'mongo' &&
    'execute' in driver &&
    typeof driver.execute === 'function' &&
    'db' in driver &&
    typeof driver.db === 'object' &&
    driver.db !== null
  );
}

export function requireMongoControlDriver(
  driver: ControlDriverInstance<'mongo', 'mongo'>,
): MongoControlDriverWithDb {
  if (!isMongoControlDriver(driver)) {
    throw mongoAdapterError(
      'CONFIG.VALIDATION_FAILED',
      'Expected a Mongo control driver with an execute() method and a db, as ' +
        'create() of `@prisma/orm-target-mongo/driver/control` returns.',
      { meta: { received: describeReceivedValue(driver) } },
    );
  }
  return driver;
}

export function extractDb(driver: ControlDriverInstance<'mongo', 'mongo'>): Db {
  return requireMongoControlDriver(driver).db;
}
