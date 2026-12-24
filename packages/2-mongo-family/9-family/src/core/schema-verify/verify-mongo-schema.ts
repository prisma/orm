import type { ControlPolicy } from '@internal/contract/types';
import type { TargetBoundComponentDescriptor } from '@internal/framework-components/components';
import type {
  DatabaseCapabilitiesNotProvided,
  OperationContext,
  VerifyDatabaseSchemaResult,
} from '@internal/framework-components/control';
import {
  databaseCapabilitiesNotProvidedIssue,
  databaseCapabilitiesNotProvidedText,
  VERIFY_CODE_SCHEMA_FAILURE,
} from '@internal/framework-components/control';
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
import {
  DatabaseCapabilitiesNode,
  type MongoDatabaseCapabilitiesNotProvidedFn,
  VERIFY_CODE_DATABASE_CAPABILITIES_NOT_PROVIDED,
} from './database-capabilities-not-provided';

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
  /** The target's check of the database, when it has one. */
  readonly databaseCapabilitiesNotProvided?: MongoDatabaseCapabilitiesNotProvidedFn | undefined;
}

function verdictOf(
  failureCount: number,
  notProvided: DatabaseCapabilitiesNotProvided | undefined,
): { readonly code?: string; readonly summary: string } {
  if (notProvided !== undefined) {
    return {
      code: VERIFY_CODE_DATABASE_CAPABILITIES_NOT_PROVIDED,
      summary: databaseCapabilitiesNotProvidedText(notProvided),
    };
  }
  if (failureCount === 0) return { summary: 'Schema matches contract' };
  return {
    code: VERIFY_CODE_SCHEMA_FAILURE,
    summary: `Schema verification found ${failureCount} issue(s)`,
  };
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
  const { failures: differences, warnings } = diffMongoSchemas(
    canonicalLive,
    canonicalExpected,
    strict,
    collectionControlPolicy,
  );

  const notProvided = options.databaseCapabilitiesNotProvided?.({ contract, schema });
  const failures = [
    ...(notProvided === undefined
      ? []
      : [
          databaseCapabilitiesNotProvidedIssue({
            path: ['requiredCapabilities'],
            expected: new DatabaseCapabilitiesNode(),
            notProvided,
          }),
        ]),
    ...differences,
  ];
  const profileHash = typeof contract.profileHash === 'string' ? contract.profileHash : '';

  return {
    ok: failures.length === 0,
    ...verdictOf(failures.length, notProvided),
    contract: {
      storageHash: contract.storage.storageHash,
      ...(profileHash ? { profileHash } : {}),
    },
    target: { expected: contract.target },
    schema: {
      issues: failures,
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

function resolveMongoCollectionControlPolicy(
  contract: MongoContract,
): (collectionName: string) => ControlPolicy {
  const policies = collectionControlPoliciesOf(contract);
  return (collectionName: string) => collectionControlPolicyOf(collectionName, policies);
}
