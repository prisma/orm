import type { JsonValue } from '@internal/contract/types';
import {
  castUnchanged,
  type DataType,
  refuseJsonValue,
} from '@internal/framework-components/codec';
import { sqlDataType } from '@internal/sql-contract/data-type';
import { pgJson } from '@internal/target-postgres/data-types';
import { isHstore } from './hstore-value';

function readHstore(json: JsonValue): JsonValue {
  if (isHstore(json)) return json;
  return refuseJsonValue('hstore/hstore', 'an object whose values are strings or null', json);
}

/**
 * A set of keys and text values. Its stored form is a JSON object, and it takes a value written as a JSON document that is such an object.
 */
export const hstoreHstore = sqlDataType('hstore/hstore', {
  texts: [{ text: 'hstore', written: true, catalog: true }],
  read: readHstore,
  casts: { [pgJson.id]: castUnchanged },
});

export const hstoreDataTypes: readonly DataType[] = [hstoreHstore];
