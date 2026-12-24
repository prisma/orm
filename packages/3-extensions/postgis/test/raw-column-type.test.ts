import { describe, expect, it } from 'vitest';
import {
  planColumnTypeChange,
  rawColumnType,
} from '../../../3-targets/postgres/2-adapter/test/helpers/plan-column-type-change';
import postgis from '../src/exports/control';

const geometry = (srid?: number) => ({
  dataType: 'postgis/geometry',
  codecId: 'pg/geometry@1',
  ...(srid === undefined ? {} : { typeParams: { srid } }),
});

describe('a raw geometry column, as a Prisma 7 schema has it, beside the PostGIS type', () => {
  it.each([
    ['geometry', geometry()],
    ['geometry(Geometry,4326)', geometry(4326)],
  ])('plans nothing between %s and the type, in either direction', async (text, type) => {
    expect({
      toType: await planColumnTypeChange(rawColumnType(text), type, [postgis]),
      toRaw: await planColumnTypeChange(type, rawColumnType(text), [postgis]),
    }).toEqual({ toType: [], toRaw: [] });
  });

  it('plans a destructive change to another SRID, and from a column of one geometry type', async () => {
    expect({
      srid: await planColumnTypeChange(rawColumnType('geometry(Geometry,4326)'), geometry(3857), [
        postgis,
      ]),
      subtype: await planColumnTypeChange(rawColumnType('geometry(Point,4326)'), geometry(4326), [
        postgis,
      ]),
    }).toEqual({
      srid: ['destructive: Alter type of "item"."value" to geometry(Geometry,3857)'],
      subtype: ['destructive: Alter type of "item"."value" to geometry(Geometry,4326)'],
    });
  });
});
