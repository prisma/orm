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
 * The names a query operation may not take: the built-in `fns` functions and the members of an ORM field in 8.0.
 *
 * A function or field method added after 8.0.0 does not go on this list, because that would refuse every extension that already has an operation with its name; such an operation keeps its name and wins over the built-in.
 */
export const reservedQueryOperationNames: ReadonlySet<string> = new Set([
  'and',
  'asc',
  'buildAst',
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
  'ne',
  'neq',
  'notExists',
  'notIn',
  'or',
  'raw',
  'returnType',
]);

export function createSqlOperationRegistry(): SqlOperationRegistry {
  const registry = createOperationRegistry<SqlOperationEntry>();
  return {
    register(name, descriptor, contributorId) {
      if (reservedQueryOperationNames.has(name)) {
        throw structuredError(
          'CONTRACT.PACK_CONTRIBUTION_INVALID',
          `Package "${contributorId}" provides the query operation "${name}", which is the name of a built-in function or field method. Rename the operation in "${contributorId}"; an extension avoids this by giving its operations a prefix of its own.`,
          { meta: { operation: name, packages: [contributorId] } },
        );
      }
      registry.register(name, descriptor, contributorId);
    },
    settle: (codecs) => registry.settle(codecs),
  };
}
