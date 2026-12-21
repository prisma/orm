import { defineIndexTypes } from '@internal/sql-contract/index-types';
import { type } from 'arktype';

const positiveInteger = type('number.integer > 0 | /^[1-9][0-9]*$/');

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
