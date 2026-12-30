import type { QueryOperationTypeEntry } from '@internal/sql-contract/types';
import { expectTypeOf, test } from 'vitest';
import type { CodecTypes } from '../src/types/codec-types';
import type { QueryOperationTypes } from '../src/types/operation-types';

test('the query operations are a record of operation entries', () => {
  expectTypeOf<QueryOperationTypes<CodecTypes>>().toExtend<
    Record<string, QueryOperationTypeEntry>
  >();
});
