import type { SqlAggregateDescriptor } from '@internal/sql-relational-core/aggregate-descriptor-registry';
import { VECTOR_CODEC_ID } from './constants';

const overVectors = <const Operation extends string>(operation: Operation) =>
  ({
    operation,
    input: { kind: 'codec', codecId: VECTOR_CODEC_ID },
    output: { kind: 'self' },
    nullable: true,
  }) as const satisfies SqlAggregateDescriptor;

/** pgvector's `avg` and `sum` over `vector`: the element-wise mean and sum, a vector of the column's dimension, or null over no rows. */
export const pgvectorAggregateDescriptors = [overVectors('avg'), overVectors('sum')] as const;
