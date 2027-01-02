import type { Contract, ContractSignatureRecord } from '@internal/contract/types';
import { errorDatabasePoliciesCorrupt } from '@internal/errors/execution';
import type { TargetBoundComponentDescriptor } from '@internal/framework-components/components';
import type {
  ChangeStrategy,
  ContractSignatureHashes,
  ControlDriverInstance,
  ControlExtensionDescriptor,
  ControlFamilyInstance,
  LeftoverSignature,
  SchemaDiffIssue,
  SpaceDatabasePoliciesConflict,
  SpaceSignOutcome,
  SpaceToSign,
  VerifyDatabaseSchemaResult,
} from '@internal/framework-components/control';
import type {
  AggregateContractSpace,
  ContractSpaceAggregate,
} from '@internal/migration-tools/aggregate-loading';
import {
  collectAggregateNamespaces,
  requireHeadRef,
  spacesInApplyOrder,
} from '@internal/migration-tools/aggregate-planning';
import {
  signaturesOutsideAggregate,
  verifyMigration,
} from '@internal/migration-tools/aggregate-verification';
import type { SnapshotContentVerifier } from '@internal/migration-tools/contract-snapshot-store';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import { notOk, ok, type Result } from '@internal/utils/result';
import type { FutureCase } from '@internal/utils/types';
import { CliStructuredError } from '../../utils/cli-errors';
import { errorDatabasePoliciesMovedDuringSign } from '../../utils/policy-errors';
import type { CliInvocation } from '../../utils/printed-command';
import type { OnControlProgress, SignatureNotRemovedReport } from '../types';
import { buildContractSpaceAggregate } from './contract-space-aggregate-loader';
import { checkRunPolicies, databasePoliciesInForce } from './database-policies';
import { runIntrospection } from './db-verify';
import { appSpaceOf } from './plan-arguments';
import { signaturesNotRemoved } from './run-migration';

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

/** A space `db sign` did not sign because the live schema does not satisfy its contract; its signature is left as it was. */
export interface DbSignSpaceFailure {
  readonly space: string;
  readonly status: 'failed';
  readonly contract: ContractSignatureHashes;
  readonly schema: VerifyDatabaseSchemaResult;
}

/** A space `db sign` refused because its head ref requires invariants its contract signature does not record; only `db migrate` can provide them. `schema` is present when the live schema does not satisfy the space's contract either. */
export interface DbSignSpaceMissingInvariants {
  readonly space: string;
  readonly status: 'missing-invariants';
  readonly contract: ContractSignatureHashes;
  readonly missingInvariants: readonly string[];
  readonly schema?: VerifyDatabaseSchemaResult;
}

/**
 * What `db sign` did with one contract space: what the family's signing did to its signature ({@link SpaceSignOutcome}), `failed` when the live schema does not satisfy the space's contract, or `missing-invariants` when its signature lacks invariants its head ref requires.
 */
export type DbSignSpaceOutcome =
  | Exclude<SpaceSignOutcome, SpaceDatabasePoliciesConflict>
  | DbSignSpaceFailure
  | DbSignSpaceMissingInvariants;

type KnownSpaceSignOutcome = Exclude<
  SpaceSignOutcome,
  { readonly status: FutureCase } | { readonly reason: FutureCase }
>;

/** The outcomes this release's {@link executeDbSign} returns: it refuses an outcome it does not know. */
export type KnownDbSignSpaceOutcome = Exclude<
  DbSignSpaceOutcome,
  { readonly status: FutureCase } | { readonly reason: FutureCase }
>;

/** The outcome, or what it says that this release does not know: a family of a later release may report one. */
function outcomeOrUnknownText(outcome: SpaceSignOutcome): KnownSpaceSignOutcome | string {
  switch (outcome.status) {
    case 'created':
    case 'updated':
    case 'unchanged':
      return outcome;
    case 'conflict': {
      if (outcome.reason === 'storageHash' || outcome.reason === 'databasePolicies') {
        return outcome;
      }
      const later: FutureCase = outcome.reason;
      return `a signature conflict for the reason "${later}"`;
    }
    default: {
      const later: FutureCase = outcome.status;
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
      const later: FutureCase = outcome.reason;
      throw new InvariantError(`db sign returned a signature conflict for the reason "${later}".`);
    }
    default: {
      const later: FutureCase = outcome.status;
      throw new InvariantError(`db sign returned the outcome "${later}".`);
    }
  }
}

export interface ExecuteDbSignSuccess {
  /** The app space first, then each extension space in declaration order. */
  readonly spaces: readonly DbSignSpaceOutcome[];
  /** What the check of the app space's schema only warned about, also when the space was signed; absent when it warned about nothing. */
  readonly appWarnings?: readonly SchemaDiffIssue[];
  /** The database's change policy in force: the one it records, or the default when it records none. */
  readonly changePolicy: readonly ChangeStrategy[];
  /** The signatures of spaces the project no longer has that the sign removed. It removes them only when every space signed. */
  readonly removedSignatures: readonly LeftoverSignature[];
  /** The leftover signatures it was to remove and did not, because another process changed them after they were read; the next command that writes signatures removes them. */
  readonly signaturesNotRemoved: readonly SignatureNotRemovedReport[];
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
    migrationsDir: options.migrationsDir,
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
  /** Where the snapshot store is, which says which signatures of spaces outside the aggregate are leftover. */
  readonly migrationsDir: string;
  readonly frameworkComponents: ReadonlyArray<TargetBoundComponentDescriptor<TFamilyId, TTargetId>>;
  /** The command line the advice of a refusal repeats. */
  readonly invocation: CliInvocation;
  /** Sign even when the database's change policy permits only migrations. Every other check still applies, and the recorded policies are kept. */
  readonly force?: boolean;
  readonly onProgress?: OnControlProgress;
}

function signatureHashes(
  signature: ContractSignatureRecord | undefined,
): ContractSignatureHashes | null {
  return signature === undefined
    ? null
    : { storageHash: signature.storageHash, profileHash: signature.profileHash };
}

function missingInvariants(
  space: AggregateContractSpace,
  signature: ContractSignatureRecord | undefined,
): readonly string[] {
  const recorded = new Set(signature?.invariants ?? []);
  return requireHeadRef(space)
    .invariants.filter((id) => !recorded.has(id))
    .sort();
}

function contractHashes(space: AggregateContractSpace): ContractSignatureHashes {
  const contract = space.contract();
  return { storageHash: contract.storage.storageHash, profileHash: contract.profileHash };
}

/**
 * Reads every space's signature, verifies every contract space of the aggregate against the live schema without strict mode, then writes the signature of every space that verified in one call to the family, each only while it still holds the hashes read here. When every space verified, the same call removes the leftover signatures of spaces the project no longer has ({@link signaturesOutsideAggregate}); a partial sign removes none. A space that fails verification is reported with its schema result and keeps its signature; a space whose signature another process wrote in the meantime is reported as a conflict and keeps that signature. The family gets the spaces in the order `migrate` applies them ({@link spacesInApplyOrder}).
 *
 * A space whose head ref requires invariants its contract signature does not record is refused and keeps its signature, since only running the migrations that provide them can record them.
 */
export async function signContractSpaces<TFamilyId extends string, TTargetId extends string>(
  options: SignContractSpacesOptions<TFamilyId, TTargetId>,
): Promise<ExecuteDbSignResult> {
  const { driver, familyInstance, aggregate, frameworkComponents, onProgress } = options;
  const signatures = await familyInstance.readAllSignatures({ driver });
  const appSpaceId = aggregate.app.spaceId;
  const inForce = databasePoliciesInForce(
    await familyInstance.readDatabaseConfig({ driver }),
    familyInstance.databaseConfigLocation,
  );
  const permitted = checkRunPolicies({
    command: 'db sign',
    app: appSpaceOf(aggregate),
    signatures,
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
    signaturesBySpaceId: signatures,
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
        (space) =>
          [space.spaceId, missingInvariants(space, signatures.get(space.spaceId))] as const,
      )
      .filter(([, missing]) => missing.length > 0),
  );
  const toSign: readonly SpaceToSign[] = spacesInApplyOrder(aggregate)
    .filter((space) => schemaOf(space).ok && !missingBySpace.has(space.spaceId))
    .map((space) => ({
      space: space.spaceId,
      contract: space.contract(),
      expected: signatureHashes(signatures.get(space.spaceId)),
    }));

  const signsEverySpace = toSign.length === allSpaces.length;
  const { leftover } = signsEverySpace
    ? await signaturesOutsideAggregate({
        aggregate,
        signatures,
        migrationsDir: options.migrationsDir,
      })
    : { leftover: [] };

  onProgress?.({ action: 'dbSign', kind: 'spanStart', spanId: 'sign', label: 'Signing database' });
  const signed = await familyInstance.signSpaces({
    driver,
    spaces: toSign,
    expectedDatabasePolicies: inForce,
    ...(leftover.length === 0 ? {} : { leftoverSignatures: leftover }),
  });
  const { outcomes, removedSignatures } = signed;
  const read = outcomes.map(outcomeOrUnknownText);
  const unknown = read.find((outcome) => typeof outcome === 'string');
  const known = read.filter(
    (outcome): outcome is KnownSpaceSignOutcome => typeof outcome !== 'string',
  );
  const policiesConflict = known.find(
    (outcome): outcome is SpaceDatabasePoliciesConflict =>
      outcome.status === 'conflict' && outcome.reason === 'databasePolicies',
  );
  onProgress?.({
    action: 'dbSign',
    kind: 'spanEnd',
    spanId: 'sign',
    outcome: policiesConflict === undefined && unknown === undefined ? 'ok' : 'error',
  });
  if (unknown !== undefined) {
    const signed = known.flatMap((outcome) =>
      outcome.status === 'conflict' ? [] : [`"${outcome.space}"`],
    );
    const written =
      signed.length === 0
        ? ''
        : ` The contract signatures of ${signed.length === 1 ? 'space' : 'spaces'} ${signed.join(', ')} now hold ${signed.length === 1 ? 'its' : 'their'} contract's hashes, but no ref was advanced.`;
    return notOk(
      new CliStructuredError(
        'CLI.UNEXPECTED',
        'Signing reported an outcome this CLI does not know',
        {
          why: `The family's signing reported ${unknown}, which this version of the CLI cannot read. The family package may be from a later release than the CLI.${written}`,
          fix: "Install the same release of every Prisma package, then run db sign again. Running it again is safe: a signature that already holds its contract's hashes is left unchanged.",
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
  const outcomeOf = new Map(
    known.flatMap((outcome) =>
      outcome.status === 'conflict' && outcome.reason === 'databasePolicies'
        ? []
        : [[outcome.space, outcome] as const],
    ),
  );

  const appWarnings = schemaOf(aggregate.app).schema.warnings?.issues ?? [];

  return ok({
    ...(appWarnings.length === 0 ? {} : { appWarnings }),
    spaces: allSpaces.map((space): DbSignSpaceOutcome => {
      const outcome = outcomeOf.get(space.spaceId);
      if (outcome !== undefined) return outcome;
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
    removedSignatures,
    signaturesNotRemoved:
      policiesConflict === undefined && known.every((outcome) => outcome.status !== 'conflict')
        ? signaturesNotRemoved(leftover, signed)
        : [],
  });
}
