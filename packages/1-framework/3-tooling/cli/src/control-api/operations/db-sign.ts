import type { Contract, ContractMarkerRecord } from '@internal/contract/types';
import { errorDatabasePoliciesCorrupt } from '@internal/errors/execution';
import type { TargetBoundComponentDescriptor } from '@internal/framework-components/components';
import type {
  ChangeStrategy,
  ControlDriverInstance,
  ControlExtensionDescriptor,
  ControlFamilyInstance,
  MarkerHashes,
  SpaceDatabasePoliciesConflict,
  SpaceSignature,
  SpaceToSign,
  VerifyDatabaseSchemaResult,
} from '@internal/framework-components/control';
import {
  type AggregateContractSpace,
  type ContractSpaceAggregate,
  collectAggregateNamespaces,
  requireHeadRef,
  spacesInApplyOrder,
  verifyMigration,
} from '@internal/migration-tools/aggregate';
import type { SnapshotContentVerifier } from '@internal/migration-tools/contract-snapshot-store';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import { notOk, ok, type Result } from '@internal/utils/result';
import { CliStructuredError } from '../../utils/cli-errors';
import { errorDatabasePoliciesMovedDuringSign } from '../../utils/policy-errors';
import type { CliInvocation } from '../../utils/printed-command';
import type { OnControlProgress } from '../types';
import { buildContractSpaceAggregate } from './contract-space-aggregate-loader';
import { checkRunPolicies, databasePoliciesInForce } from './database-policies';
import { runIntrospection } from './db-verify';
import { appSpaceOf } from './plan-arguments';

export interface ExecuteDbSignOptions<TFamilyId extends string, TTargetId extends string> {
  readonly driver: ControlDriverInstance<TFamilyId, TTargetId>;
  readonly familyInstance: ControlFamilyInstance<TFamilyId, unknown>;
  /** The app space's contract, already deserialized. */
  readonly contract: Contract;
  readonly migrationsDir: string;
  readonly targetId: TTargetId;
  readonly extensions: ReadonlyArray<ControlExtensionDescriptor<TFamilyId, TTargetId>>;
  readonly frameworkComponents: ReadonlyArray<TargetBoundComponentDescriptor<TFamilyId, TTargetId>>;
  readonly verifySnapshotContent?: SnapshotContentVerifier;
  /** The command line the advice of a refusal repeats. */
  readonly invocation: CliInvocation;
  /** Sign even when the database's change policy permits only migrations. Every other check still applies, and the recorded policies are kept. */
  readonly force?: boolean;
  readonly onProgress?: OnControlProgress;
}

/** A space `db sign` did not sign because the live schema does not satisfy its contract; its marker is left as it was. */
export interface DbSignSpaceFailure {
  readonly space: string;
  readonly status: 'failed';
  readonly contract: MarkerHashes;
  readonly schema: VerifyDatabaseSchemaResult;
}

/** A space `db sign` refused because its head ref requires invariants its marker does not record; only `db migrate` can provide them. `schema` is present when the live schema does not satisfy the space's contract either. */
export interface DbSignSpaceMissingInvariants {
  readonly space: string;
  readonly status: 'missing-invariants';
  readonly contract: MarkerHashes;
  readonly missingInvariants: readonly string[];
  readonly schema?: VerifyDatabaseSchemaResult;
}

/**
 * What `db sign` did with one contract space: what the family's signing did to its marker ({@link SpaceSignature}), `failed` when the live schema does not satisfy the space's contract, or `missing-invariants` when its marker lacks invariants its head ref requires.
 */
export type DbSignSpaceOutcome =
  | Exclude<SpaceSignature, SpaceDatabasePoliciesConflict>
  | DbSignSpaceFailure
  | DbSignSpaceMissingInvariants;

type KnownSpaceSignature = Exclude<
  SpaceSignature,
  { readonly status: '%future added value' } | { readonly reason: '%future added value' }
>;

/** The outcomes this release's {@link executeDbSign} returns: it refuses a signature it does not know. */
export type KnownDbSignSpaceOutcome = Exclude<
  DbSignSpaceOutcome,
  { readonly status: '%future added value' } | { readonly reason: '%future added value' }
>;

/** The signature, or what it says that this release does not know: a family of a later release may report one. */
function signatureOrUnknownText(signature: SpaceSignature): KnownSpaceSignature | string {
  switch (signature.status) {
    case 'created':
    case 'updated':
    case 'unchanged':
      return signature;
    case 'conflict': {
      if (signature.reason === 'storageHash' || signature.reason === 'databasePolicies') {
        return signature;
      }
      const later: '%future added value' = signature.reason;
      return `a marker conflict for the reason "${later}"`;
    }
    default: {
      const later: '%future added value' = signature.status;
      return `the outcome "${later}"`;
    }
  }
}

/** The outcome {@link executeDbSign} returned, as this release's own code reads it. */
export function knownDbSignSpaceOutcome(outcome: DbSignSpaceOutcome): KnownDbSignSpaceOutcome {
  switch (outcome.status) {
    case 'created':
    case 'updated':
    case 'unchanged':
    case 'failed':
    case 'missing-invariants':
      return outcome;
    case 'conflict': {
      if (outcome.reason === 'storageHash') return outcome;
      const later: '%future added value' = outcome.reason;
      throw new InvariantError(`db sign returned a marker conflict for the reason "${later}".`);
    }
    default: {
      const later: '%future added value' = outcome.status;
      throw new InvariantError(`db sign returned the outcome "${later}".`);
    }
  }
}

export interface ExecuteDbSignSuccess {
  /** The app space first, then each extension space in declaration order. */
  readonly spaces: readonly DbSignSpaceOutcome[];
  /** The database's change policy in force: the one it records, or the default when it records none. */
  readonly changePolicy: readonly ChangeStrategy[];
}

export type ExecuteDbSignResult = Result<ExecuteDbSignSuccess, CliStructuredError>;

/**
 * Loads the contract-space aggregate and signs it with {@link signContractSpaces}.
 */
export async function executeDbSign<TFamilyId extends string, TTargetId extends string>(
  options: ExecuteDbSignOptions<TFamilyId, TTargetId>,
): Promise<ExecuteDbSignResult> {
  const { familyInstance } = options;
  const loaded = await buildContractSpaceAggregate({
    targetId: options.targetId,
    migrationsDir: options.migrationsDir,
    appContract: options.contract,
    extensions: options.extensions,
    deserializeContract: (json) => familyInstance.deserializeContract(json),
    ...ifDefined('verifySnapshotContent', options.verifySnapshotContent),
  });
  if (!loaded.ok) return notOk(loaded.failure);
  return signContractSpaces({
    driver: options.driver,
    familyInstance,
    aggregate: loaded.value,
    frameworkComponents: options.frameworkComponents,
    invocation: options.invocation,
    ...ifDefined('force', options.force),
    ...ifDefined('onProgress', options.onProgress),
  });
}

export interface SignContractSpacesOptions<TFamilyId extends string, TTargetId extends string> {
  readonly driver: ControlDriverInstance<TFamilyId, TTargetId>;
  readonly familyInstance: ControlFamilyInstance<TFamilyId, unknown>;
  readonly aggregate: ContractSpaceAggregate;
  readonly frameworkComponents: ReadonlyArray<TargetBoundComponentDescriptor<TFamilyId, TTargetId>>;
  /** The command line the advice of a refusal repeats. */
  readonly invocation: CliInvocation;
  /** Sign even when the database's change policy permits only migrations. Every other check still applies, and the recorded policies are kept. */
  readonly force?: boolean;
  readonly onProgress?: OnControlProgress;
}

function markerHashes(marker: ContractMarkerRecord | undefined): MarkerHashes | null {
  return marker === undefined
    ? null
    : { storageHash: marker.storageHash, profileHash: marker.profileHash };
}

function missingInvariants(
  space: AggregateContractSpace,
  marker: ContractMarkerRecord | undefined,
): readonly string[] {
  const recorded = new Set(marker?.invariants ?? []);
  return requireHeadRef(space)
    .invariants.filter((id) => !recorded.has(id))
    .sort();
}

function contractHashes(space: AggregateContractSpace): MarkerHashes {
  const contract = space.contract();
  return { storageHash: contract.storage.storageHash, profileHash: contract.profileHash };
}

/**
 * Reads every space's marker, verifies every contract space of the aggregate against the live schema without strict mode, then writes the marker of every space that verified in one call to the family, each only while it still holds the hashes read here. A space that fails verification is reported with its schema result and keeps its marker; a space whose marker another process wrote in the meantime is reported as a conflict and keeps that marker. The family gets the spaces in the order `migrate` applies them ({@link spacesInApplyOrder}).
 *
 * A space whose head ref requires invariants its marker does not record is refused and keeps its marker, since only running the migrations that provide them can record them.
 */
export async function signContractSpaces<TFamilyId extends string, TTargetId extends string>(
  options: SignContractSpacesOptions<TFamilyId, TTargetId>,
): Promise<ExecuteDbSignResult> {
  const { driver, familyInstance, aggregate, frameworkComponents, onProgress } = options;
  const markers = await familyInstance.readAllMarkers({ driver });
  const appSpaceId = aggregate.app.spaceId;
  const inForce = databasePoliciesInForce(
    await familyInstance.readDatabaseConfig({ driver }),
    familyInstance.databaseConfigLocation,
  );
  const permitted = checkRunPolicies({
    command: 'db sign',
    app: appSpaceOf(aggregate),
    markers,
    inForce,
    ref: undefined,
    permitPolicyChange: false,
    overrideChangePolicy: options.force === true,
    targetHash: aggregate.app.contract().storage.storageHash,
    invocation: options.invocation,
  });
  if (!permitted.ok) return notOk(permitted.failure);

  const schemaIntrospection = await runIntrospection({
    action: 'dbSign',
    driver,
    familyInstance,
    onProgress,
    contract: collectAggregateNamespaces(aggregate),
  });
  const verified = verifyMigration({
    aggregate,
    markersBySpaceId: markers,
    schemaIntrospection,
    mode: 'lenient',
    verifySchemaForSpace: (schema, space) =>
      familyInstance.verifySchema({
        contract: space.contract(),
        schema,
        strict: false,
        frameworkComponents,
      }),
  });
  if (!verified.ok) {
    return notOk(
      new CliStructuredError('MIGRATION.CONTRACT_SPACE_VIOLATION', 'Aggregate verifier failed', {
        why: verified.failure.detail,
        fix: 'Check database connectivity and the introspection tooling.',
        docsUrl: 'https://pris.ly/contract-spaces',
      }),
    );
  }

  const schemaOf = (space: AggregateContractSpace): VerifyDatabaseSchemaResult => {
    const schema = verified.value.schemaCheck.perSpace.get(space.spaceId);
    if (schema === undefined) {
      throw new InvariantError(
        `the aggregate verifier returned no schema result for contract space "${space.spaceId}"`,
      );
    }
    return schema;
  };
  const allSpaces = [aggregate.app, ...aggregate.extensions];
  const missingBySpace = new Map(
    allSpaces
      .map(
        (space) => [space.spaceId, missingInvariants(space, markers.get(space.spaceId))] as const,
      )
      .filter(([, missing]) => missing.length > 0),
  );
  const toSign: readonly SpaceToSign[] = spacesInApplyOrder(aggregate)
    .filter((space) => schemaOf(space).ok && !missingBySpace.has(space.spaceId))
    .map((space) => ({
      space: space.spaceId,
      contract: space.contract(),
      expected: markerHashes(markers.get(space.spaceId)),
    }));

  onProgress?.({ action: 'dbSign', kind: 'spanStart', spanId: 'sign', label: 'Signing database' });
  const signatures = await familyInstance.signSpaces({
    driver,
    spaces: toSign,
    expectedDatabasePolicies: inForce,
  });
  const read = signatures.map(signatureOrUnknownText);
  const unknown = read.find((signature) => typeof signature === 'string');
  const known = read.filter(
    (signature): signature is KnownSpaceSignature => typeof signature !== 'string',
  );
  const policiesConflict = known.find(
    (signature): signature is SpaceDatabasePoliciesConflict =>
      signature.status === 'conflict' && signature.reason === 'databasePolicies',
  );
  onProgress?.({
    action: 'dbSign',
    kind: 'spanEnd',
    spanId: 'sign',
    outcome: policiesConflict === undefined && unknown === undefined ? 'ok' : 'error',
  });
  if (unknown !== undefined) {
    const signed = known.flatMap((signature) =>
      signature.status === 'conflict' ? [] : [`"${signature.space}"`],
    );
    const written =
      signed.length === 0
        ? ''
        : ` The markers of ${signed.length === 1 ? 'space' : 'spaces'} ${signed.join(', ')} now hold ${signed.length === 1 ? 'its' : 'their'} contract's hashes, but no ref was advanced.`;
    return notOk(
      new CliStructuredError(
        'CLI.UNEXPECTED',
        'Signing reported an outcome this CLI does not know',
        {
          why: `The family's signing reported ${unknown}, which this version of the CLI cannot read. The family package may be from a later release than the CLI.${written}`,
          fix: "Install the same release of every Prisma package, then run db sign again. Running it again is safe: a marker that already holds its contract's hashes is left unchanged.",
        },
      ),
    );
  }
  if (policiesConflict !== undefined) {
    const { comparison } = policiesConflict;
    if (comparison.kind === 'unreadable') {
      throw errorDatabasePoliciesCorrupt({
        why: comparison.why,
        databaseConfigLocation: familyInstance.databaseConfigLocation,
      });
    }
    return notOk(
      errorDatabasePoliciesMovedDuringSign({
        spaceId: appSpaceId,
        checked: policiesConflict.checked,
        found: comparison.found,
        invocation: options.invocation,
      }),
    );
  }
  const signatureOf = new Map(
    known.flatMap((signature) =>
      signature.status === 'conflict' && signature.reason === 'databasePolicies'
        ? []
        : [[signature.space, signature] as const],
    ),
  );

  return ok({
    spaces: allSpaces.map((space): DbSignSpaceOutcome => {
      const signature = signatureOf.get(space.spaceId);
      if (signature !== undefined) return signature;
      const missing = missingBySpace.get(space.spaceId);
      const schema = schemaOf(space);
      return missing === undefined
        ? { space: space.spaceId, status: 'failed', contract: contractHashes(space), schema }
        : {
            space: space.spaceId,
            status: 'missing-invariants',
            contract: contractHashes(space),
            missingInvariants: missing,
            ...(schema.ok ? {} : { schema }),
          };
    }),
    changePolicy: inForce.change,
  });
}
