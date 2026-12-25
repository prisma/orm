import type { ControlPolicy } from '@internal/contract/types';
import type { TargetBoundComponentDescriptor } from '@internal/framework-components/components';
import type {
  OperationContext,
  SchemaDiffIssue,
  VerifyDatabaseSchemaResult,
} from '@internal/framework-components/control';
import { VERIFY_CODE_SCHEMA_FAILURE } from '@internal/framework-components/control';
import {
  collectionControlPoliciesOf,
  collectionControlPolicyOf,
  type MongoContract,
} from '@internal/mongo-contract';
import type { MongoSchemaIR } from '@internal/mongo-schema-ir';
import { ifDefined } from '@internal/utils/defined';
import { contractToMongoSchemaIR } from '../contract-to-schema';
import { diffMongoSchemas } from '../schema-diff';
import { canonicalizeSchemasForVerification } from './canonicalize-introspection';

export interface VerifyMongoSchemaOptions {
  readonly contract: MongoContract;
  readonly schema: MongoSchemaIR;
  readonly strict: boolean;
  readonly context?: OperationContext;
  /**
   * Active framework components participating in this composition. Mongo
   * verification does not currently consult them, but the parameter exists
   * for parity with the SQL family verify so callers can pass the same envelope.
   */
  readonly frameworkComponents: ReadonlyArray<TargetBoundComponentDescriptor<'mongo', string>>;
  /** Explains a declared collection that is missing from `schema` only because it was not read. */
  readonly explainUnreadCollection?: ((collection: string) => string) | undefined;
}

export function verifyMongoSchema(options: VerifyMongoSchemaOptions): VerifyDatabaseSchemaResult {
  const { contract, schema, strict, context } = options;
  const startTime = Date.now();

  const expectedIR = contractToMongoSchemaIR(contract);
  // Strip server-applied defaults (and authored equivalents) before diffing so
  // the verifier compares like-with-like — see `canonicalize-introspection.ts`.
  const { live: canonicalLive, expected: canonicalExpected } = canonicalizeSchemasForVerification(
    schema,
    expectedIR,
  );
  const collectionControlPolicy = resolveMongoCollectionControlPolicy(contract);
  const { failures, warnings } = diffMongoSchemas(
    canonicalLive,
    canonicalExpected,
    strict,
    collectionControlPolicy,
  );

  const issues = failures.map((issue) => explained(issue, schema, options.explainUnreadCollection));
  const ok = failures.length === 0;
  const profileHash = typeof contract.profileHash === 'string' ? contract.profileHash : '';

  return {
    ok,
    ...ifDefined('code', ok ? undefined : VERIFY_CODE_SCHEMA_FAILURE),
    summary: ok
      ? 'Schema matches contract'
      : `Schema verification found ${failures.length} issue(s)`,
    contract: {
      storageHash: contract.storage.storageHash,
      ...(profileHash ? { profileHash } : {}),
    },
    target: { expected: contract.target },
    schema: {
      issues,
      warnings: { issues: warnings },
    },
    meta: {
      strict,
      ...ifDefined('contractPath', context?.contractPath),
      ...ifDefined('configPath', context?.configPath),
    },
    timings: { total: Date.now() - startTime },
  };
}

/** The issue with an explanation when it reports a collection as missing that the database has. */
function explained(
  issue: SchemaDiffIssue,
  schema: MongoSchemaIR,
  explain: VerifyMongoSchemaOptions['explainUnreadCollection'],
): SchemaDiffIssue {
  const [collection, ...rest] = issue.path;
  if (
    explain === undefined ||
    collection === undefined ||
    rest.length > 0 ||
    issue.actual !== undefined ||
    schema.unreadCollections?.includes(collection) !== true
  ) {
    return issue;
  }
  return { ...issue, explanation: { cause: 'differs', text: explain(collection) } };
}

function resolveMongoCollectionControlPolicy(
  contract: MongoContract,
): (collectionName: string) => ControlPolicy {
  const policies = collectionControlPoliciesOf(contract);
  return (collectionName: string) => collectionControlPolicyOf(collectionName, policies);
}
