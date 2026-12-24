import { describe, expect, it } from 'vitest';
import {
  planColumnTypeChange,
  rawColumnType,
} from '../../../3-targets/postgres/2-adapter/test/helpers/plan-column-type-change';
import pgvector from '../src/exports/control';

const vector = (length: number) => ({
  dataType: 'pgvector/vector',
  codecId: 'pg/vector@1',
  typeParams: { length },
});

const plan = (...[from, to]: Parameters<typeof planColumnTypeChange>) =>
  planColumnTypeChange(from, to, [pgvector]);

describe('a raw vector(3) column, as a Prisma 7 schema has it, beside the vector type', () => {
  it('plans nothing between the two, in either direction, since the database column is the same', async () => {
    expect({
      toVector: await plan(rawColumnType('vector(3)'), vector(3)),
      toRaw: await plan(vector(3), rawColumnType('vector(3)')),
      list: await plan(rawColumnType('vector(3)[]'), {
        ...vector(3),
        many: { elementNullable: false },
      }),
    }).toEqual({ toVector: [], toRaw: [], list: [] });
  });

  it('plans a destructive change to another length, in either direction', async () => {
    expect({
      toVector: await plan(rawColumnType('vector(3)'), vector(4)),
      toRaw: await plan(vector(3), rawColumnType('vector(4)')),
    }).toEqual({
      toVector: ['destructive: Alter type of "item"."value" to vector(4)'],
      toRaw: ['destructive: Alter type of "item"."value" to vector(4)'],
    });
  });
});
