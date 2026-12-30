import { MinKey } from 'bson';

const BSON_VERSION = Symbol.for('@@mdb.bson.version');

/** The major version of the `bson` this package loads, which every `bson` class instance it can serialise carries. */
export const BSON_MAJOR: unknown = Reflect.get(new MinKey(), BSON_VERSION);

/** Whether a `bson` class instance comes from the same major version of `bson`, rather than being a look-alike or from another version. */
export function createdByBsonMajor(value: object): boolean {
  return Reflect.get(value, BSON_VERSION) === BSON_MAJOR;
}
