import type { SqlAggregateDescriptor } from '@internal/sql-relational-core/aggregate-descriptor-registry';
import { mysqlAggregateDescriptors } from '@internal/target-mysql/aggregates';

/** What this adapter adds to every contract it runs: the aggregate overloads it lists. `prisma contract emit` reads them through the adapter's descriptor, and the TypeScript `defineContract` passes them to the contract build. */
export const mysqlAdapterContractContributions = {
  types: {
    aggregateDescriptors: mysqlAggregateDescriptors satisfies ReadonlyArray<SqlAggregateDescriptor>,
  },
} as const;
