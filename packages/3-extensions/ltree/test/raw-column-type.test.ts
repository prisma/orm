import { describe, expect, it } from 'vitest';
import {
  planColumnTypeChange,
  rawColumnType,
} from '../../../3-targets/postgres/2-adapter/test/helpers/plan-column-type-change';
import ltreePack from '../src/exports/control';

const ltree = { dataType: 'ltree/ltree', codecId: 'pg/ltree@1' };

describe('a raw ltree column, as a Prisma 7 schema has it, beside the ltree type', () => {
  it('plans nothing between the two, in either direction, since the database column is the same', async () => {
    expect({
      toType: await planColumnTypeChange(rawColumnType('ltree'), ltree, [ltreePack]),
      toRaw: await planColumnTypeChange(ltree, rawColumnType('ltree'), [ltreePack]),
    }).toEqual({ toType: [], toRaw: [] });
  });

  it('plans a destructive change from a raw column of another type', async () => {
    expect(await planColumnTypeChange(rawColumnType('tsvector'), ltree, [ltreePack])).toEqual([
      'destructive: Alter type of "item"."value" to ltree',
    ]);
  });
});
