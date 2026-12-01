import type {
  OperationDescriptor,
  OperationDescriptors,
  OperationRegistry,
  SettledOperations,
} from '@internal/operations';
import { createOperationRegistry } from '@internal/operations';
import type { QueryOperationTypeEntry } from '@internal/sql-contract/types';
import { structuredError } from '@internal/utils/structured-error';

export interface SqlLoweringSpec {
  readonly targetFamily: 'sql';
  readonly template: string;
}

/**
 * Runtime shape of a SQL operation entry — tightened beyond the framework's
 * target-agnostic `OperationEntry` so `impl` returns a codec-exact
 * `QueryOperationReturn` instead of `unknown`. Consumers (ORM column helper,
 * sql-builder `fns` dispatch) can read `result.returnType.codecId` without a
 * cast.
 */
export type SqlOperationEntry = QueryOperationTypeEntry;

export type SqlOperationDescriptor = OperationDescriptor<SqlOperationEntry>;

export type SqlOperationDescriptors = OperationDescriptors<SqlOperationEntry>;

export type SqlOperationRegistry = OperationRegistry<SqlOperationEntry>;

/** The query operations of a composed stack, keyed by name and by the codec each applies to. */
export type SqlQueryOperations = SettledOperations<SqlOperationEntry>;

/**
 * The names a query operation may not take: the built-in `fns` functions, the members of an ORM field, and the aggregate operations the SQL targets have in 8.0, which `fns` offers in aggregate positions.
 *
 * A function, field method or target aggregate added after 8.0.0 does not go on this list, because that would refuse every extension that already has an operation with its name; such an operation keeps its name and wins over the built-in.
 */
export const reservedQueryOperationNames: ReadonlySet<string> = new Set([
  'and',
  'asc',
  'avg',
  'avgDecimal',
  'buildAst',
  'count',
  'countBigInt',
  'desc',
  'eq',
  'exists',
  'gt',
  'gte',
  'in',
  'isNotNull',
  'isNull',
  'like',
  'lt',
  'lte',
  'max',
  'min',
  'ne',
  'neq',
  'notExists',
  'notIn',
  'or',
  'raw',
  'returnType',
  'sum',
  'sumBigInt',
]);

export function createSqlOperationRegistry(): SqlOperationRegistry {
  const registry = createOperationRegistry<SqlOperationEntry>();
  return {
    register(name, descriptor, contributorId) {
      if (reservedQueryOperationNames.has(name)) {
        throw structuredError(
          'CONTRACT.PACK_CONTRIBUTION_INVALID',
          `Package "${contributorId}" provides the query operation "${name}", which is the name of a built-in function, field method or aggregate. Rename the operation in "${contributorId}"; an extension avoids this by giving its operations a prefix of its own.`,
          { meta: { operation: name, packages: [contributorId] } },
        );
      }
      registry.register(name, descriptor, contributorId);
    },
    settle: (codecs) => registry.settle(codecs),
  };
}

/** A name and the package that provides it. */
export interface ContributedName {
  readonly name: string;
  readonly contributorId: string;
}

/**
 * Refuses, with `CONTRACT.PACK_CONTRIBUTION_INVALID`, an extension's aggregate operation and another package's query operation with one name: in the SQL builder's aggregate positions both are `fns.<name>`, and neither name is one a later release of ours added.
 *
 * A target's aggregates are left out. Those it has in 8.0 are in `reservedQueryOperationNames`, and one it adds later gives way to an extension's operation of its name.
 */
export function assertExtensionAggregatesBesideQueryOperations(
  extensionAggregates: readonly ContributedName[],
  queryOperations: readonly ContributedName[],
): void {
  for (const aggregate of extensionAggregates) {
    const operation = queryOperations.find(
      ({ name, contributorId }) =>
        name === aggregate.name && contributorId !== aggregate.contributorId,
    );
    if (operation === undefined) continue;
    throw structuredError(
      'CONTRACT.PACK_CONTRIBUTION_INVALID',
      `Package "${aggregate.contributorId}" provides the aggregate operation "${aggregate.name}" and package "${operation.contributorId}" the query operation "${aggregate.name}", which share fns.${aggregate.name} where a query aggregates. Compose only one of these packages, or rename the operation in one of them; an extension avoids this by giving its operations a prefix of its own.`,
      {
        meta: {
          operation: aggregate.name,
          packages: [aggregate.contributorId, operation.contributorId],
        },
      },
    );
  }
}
