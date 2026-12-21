import { defineIndexTypes } from '@internal/sql-contract/index-types';
import { type } from 'arktype';

const positiveInteger = type('number.integer > 0').or(
  type('string').narrow(
    (text, context) => /^[1-9][0-9]*$/.test(text) || context.mustBe('a positive whole number'),
  ),
);

export const pgvectorIndexTypes = defineIndexTypes()
  .add('hnsw', {
    options: type({
      '+': 'reject',
      'm?': positiveInteger,
      'ef_construction?': positiveInteger,
    }),
  })
  .add('ivfflat', {
    options: type({
      '+': 'reject',
      'lists?': positiveInteger,
    }),
  });

export type PgvectorIndexTypes = typeof pgvectorIndexTypes.IndexTypes;
