import { defineIndexTypes } from '@internal/sql-contract/index-types';
import { type } from 'arktype';

function wholeNumberFrom(min: number, max: number) {
  return type('number | string')
    .narrow((value, context) => {
      const parsed =
        typeof value === 'number' || /^[1-9][0-9]*$/.test(value) ? Number(value) : Number.NaN;
      return (
        (Number.isInteger(parsed) && parsed >= min && parsed <= max) ||
        context.mustBe(`a whole number from ${min} to ${max}`)
      );
    })
    .as<number | `${number}`>();
}

export const pgvectorIndexTypes = defineIndexTypes()
  .add('hnsw', {
    options: type({
      '+': 'reject',
      'm?': wholeNumberFrom(2, 100),
      'ef_construction?': wholeNumberFrom(4, 1000),
    }),
  })
  .add('ivfflat', {
    options: type({
      '+': 'reject',
      'lists?': wholeNumberFrom(1, 32768),
    }),
  });

export type PgvectorIndexTypes = typeof pgvectorIndexTypes.IndexTypes;
