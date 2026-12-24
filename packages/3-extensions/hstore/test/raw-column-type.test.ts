import { describe, expect, it } from 'vitest';
import {
  planColumnTypeChange,
  rawColumnType,
} from '../../../3-targets/postgres/2-adapter/test/helpers/plan-column-type-change';
import hstorePack from '../src/exports/control';

const hstore = { dataType: 'hstore/hstore', codecId: 'pg/hstore@1' };

describe('a raw hstore column, as a Prisma 7 schema has it, beside the hstore type', () => {
  it('plans nothing between the two, in either direction, since the database column is the same', async () => {
    expect({
      toType: await planColumnTypeChange(rawColumnType('hstore'), hstore, [hstorePack]),
      toRaw: await planColumnTypeChange(hstore, rawColumnType('hstore'), [hstorePack]),
    }).toEqual({ toType: [], toRaw: [] });
  });

  it('plans a destructive change from a raw column of another type', async () => {
    expect(await planColumnTypeChange(rawColumnType('tsvector'), hstore, [hstorePack])).toEqual([
      'destructive: Alter type of "item"."value" to hstore',
    ]);
  });
});
