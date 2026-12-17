import type { BsonScalar } from './bson-value';
import type { MongoParamRef } from './param-ref';
import type { MongoPreparedParamRef } from './prepared-param-ref';

export type LiteralValue = string | number | boolean | null | Date;
/** A value in a command, filter or update: a literal, a BSON scalar such as an `ObjectId`, which the adapter sends to the driver as it is, a parameter, or a document or array of values. */
export type MongoValue =
  | MongoParamRef
  | MongoPreparedParamRef
  | LiteralValue
  | BsonScalar
  | MongoDocument
  | MongoArray;
export interface MongoDocument {
  readonly [key: string]: MongoValue;
}
export interface MongoArray extends ReadonlyArray<MongoValue> {}
export type MongoExpr = MongoDocument;
export type MongoUpdateDocument = Record<string, MongoValue>;
export type RawPipeline = ReadonlyArray<Record<string, unknown>>;
export type Document = Record<string, unknown>;
