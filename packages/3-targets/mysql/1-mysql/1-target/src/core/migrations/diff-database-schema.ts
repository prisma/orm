import type { Contract, ControlPolicy } from '@internal/contract/types';
import type { SqlSchemaDiffResult } from '@internal/family-sql/control';
import { contractToSchemaIR, sqlTypeLookupsOf } from '@internal/family-sql/control';
import type { TypeLookups } from '@internal/framework-components/codec';
import type { TargetBoundComponentDescriptor } from '@internal/framework-components/components';
import type { SchemaDiffIssue } from '@internal/framework-components/control';
import { diffSchemas } from '@internal/framework-components/control';
import { entityAt } from '@internal/framework-components/ir';
import type { SqlStorage, StorageTable, StorageView } from '@internal/sql-contract/types';
import { SqlSchemaIR, type SqlSchemaIRNode } from '@internal/sql-schema-ir/types';
import { mysqlResolveDefault } from '../default-normalizer';
import { mysqlError } from '../errors';
import { isViewIssue, withMysqlViewAdvice } from './view-types';

/**
 * The schema IR a contract describes on MySQL: one flat tree of tables, each column typed by the data type its codec represents. A MySQL database holds no schemas, so foreign keys name no referenced schema, as introspection reports them.
 */
export function mysqlContractToSchema(
  contract: Contract<SqlStorage> | null,
  types: TypeLookups,
): SqlSchemaIR {
  return contractToSchemaIR(contract, {
    annotationNamespace: 'mysql',
    resolveDefault: mysqlResolveDefault,
    dataTypeLookup: types.dataTypeLookup,
    codecLookup: types.codecLookup,
  });
}

/** The control policy of the table or view an issue is about. The tree is flat, so its name is the second segment of the issue's path. */
function resolveControlPolicy(
  issue: SchemaDiffIssue,
  contract: Contract<SqlStorage>,
): ControlPolicy | undefined {
  const entityName = issue.path[1];
  if (entityName === undefined) return undefined;
  const entityKind = isViewIssue(issue) ? 'view' : 'table';
  for (const namespaceId of Object.keys(contract.storage.namespaces)) {
    const entity = entityAt<StorageTable | StorageView>(contract.storage, {
      namespaceId,
      entityKind,
      entityName,
    });
    if (entity !== undefined) return entity.control;
  }
  return undefined;
}

/** The full-tree diff `db verify` derives its verdict from: the contract's tree against the one introspection built. */
export function diffMysqlSchema(input: {
  readonly contract: Contract<SqlStorage>;
  readonly schema: SqlSchemaIRNode;
  readonly frameworkComponents: ReadonlyArray<TargetBoundComponentDescriptor<'sql', string>>;
}): SqlSchemaDiffResult {
  if (!(input.schema instanceof SqlSchemaIR)) {
    throw mysqlError(
      'CONTRACT.TARGET_MISMATCH',
      'The MySQL and MariaDB schema diff received a schema tree that their introspection did not build.',
    );
  }
  const expected = mysqlContractToSchema(
    input.contract,
    sqlTypeLookupsOf(input.frameworkComponents),
  );
  const actual = input.schema;
  const namespacesWithTables = Object.values(input.contract.storage.namespaces).filter(
    (ns) => Object.keys(ns.entries.table ?? {}).length > 0,
  );
  return {
    issues: withMysqlViewAdvice(diffSchemas(expected, actual), input.frameworkComponents),
    resolveControlPolicy: (issue) => resolveControlPolicy(issue, input.contract),
    namespacePairs: namespacesWithTables.map(() => ({ actual })),
  };
}
