import type { JsonValue } from '@internal/contract/types';
import {
  castUnchanged,
  type DataType,
  readJsonString,
  refuseJsonValue,
} from '@internal/framework-components/codec';
import { sqlDataType } from '@internal/sql-contract/data-type';
import { pgText } from '@internal/target-postgres/data-types';
import { type Cube, formatCube, parseCube } from './cube-text';

const CUBE_ID = 'cube/cube';

export function readCube(json: JsonValue): Cube {
  return (
    parseCube(readJsonString(CUBE_ID, json)) ??
    refuseJsonValue(
      CUBE_ID,
      'a cube as PostgreSQL writes it, such as (1, 2) or (1, 2),(3, 4)',
      json,
    )
  );
}

/**
 * A point or box in any number of dimensions, stored as the text PostgreSQL prints for it. A value written as text takes that spelling.
 */
export const cubeCube = sqlDataType(CUBE_ID, {
  texts: [{ text: 'cube', written: true, catalog: true }],
  read: (json) => {
    readCube(json);
    return json;
  },
  spell: (json) => formatCube(readCube(json)),
  casts: { [pgText.id]: castUnchanged },
});

export const cubeDataTypes: readonly DataType[] = [cubeCube];
