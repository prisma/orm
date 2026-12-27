import type { Contract, ContractSignatureRecord } from '@internal/contract/types';
import { errorPrismaContractSpaceBehind } from '@internal/errors/control';
import type { TargetBoundComponentDescriptor } from '@internal/framework-components/components';
import type {
  ContractSpace,
  ControlDriverInstance,
  ControlExtensionDescriptor,
  ControlFamilyInstance,
  LeftoverSignature,
  SchemaDiffIssue,
  VerifyDatabaseSchemaResult,
} from '@internal/framework-components/control';
import {
  hasSchemaSubjectClassifier,
  PRISMA_CONTRACT_SPACE_ID,
} from '@internal/framework-components/control';
import type { AggregateContractSpace } from '@internal/migration-tools/aggregate-loading';
import {
  collectAggregateNamespaces,
  requireHeadRef,
} from '@internal/migration-tools/aggregate-planning';
import {
  type SignaturesOutsideAggregate,
  signaturesOutsideAggregate,
  type VerifierOutput,
  verifyMigration,
} from '@internal/migration-tools/aggregate-verification';
import type { SnapshotContentVerifier } from '@internal/migration-tools/contract-snapshot-store';
import { errorInstalledSpaceUnreachable } from '@internal/migration-tools/errors';
import {
  classificationNeedsLedger,
  classifyInstalledSpaceRow,
} from '@internal/migration-tools/space-planning';
import { castAs } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { notOk, ok, type Result } from '@internal/utils/result';
import { CliStructuredError } from '../../utils/cli-errors';
import { chooseAction } from '../../utils/next-actions';
import type { CliInvocation } from '../../utils/printed-command';
import type { ControlActionName, OnControlProgress } from '../types';
import {
  type BuildAggregateInputs,
  buildContractSpaceAggregate,
} from './contract-space-aggregate-loader';
import { mapSignatureCheckFailures } from './signature-check-failures';

/**
 * Span IDs emitted via `onProgress` during the aggregate verify flow.
 * Mirrors the span identifiers used by the legacy precheck / signature-check
 * helpers so structured-output renderers and progress tests keep working.
 */
const SPAN_IDS = {
  introspect: 'introspect',
  verify: 'verify',
} as const;

/**
 * Inputs for the aggregate `db verify` operation.
 *
 * Loader → verifier pipeline. The loader (sole descriptor-import
 * boundary) builds a {@link import('@internal/migration-tools/aggregate').ContractSpaceAggregate};
 * the aggregate verifier bundles `signatureCheck` + per-space `schemaCheck`
 * (each contract space verified against the full schema; extras stripped to its own view).
 * `mode: 'strict' | 'lenient'` maps directly to the user facing `--strict` flag.
 */
export interface ExecuteDbVerifyOptions<TFamilyId extends string, TTargetId extends string> {
  readonly driver: ControlDriverInstance<TFamilyId, TTargetId>;
  readonly familyInstance: ControlFamilyInstance<TFamilyId, unknown>;
  readonly contract: Contract;
  readonly migrationsDir: string;
  readonly targetId: TTargetId;
  readonly extensions: ReadonlyArray<ControlExtensionDescriptor<TFamilyId, TTargetId>>;
  readonly frameworkComponents: ReadonlyArray<TargetBoundComponentDescriptor<TFamilyId, TTargetId>>;
  readonly mode: 'strict' | 'lenient';
  readonly skipSchema: boolean;
  readonly skipSignature: boolean;
  /** The command line the advice of a signature mismatch repeats: its `--config` and `--db`. */
  readonly invocation?: CliInvocation;
  /** Content check for contract snapshots the aggregate loader resolves. */
  readonly verifySnapshotContent?: SnapshotContentVerifier;
  /** The Prisma contract space the target's control descriptor carries, whose row is checked against it. */
  readonly prismaContractSpace?: ContractSpace;
  readonly onProgress?: OnControlProgress;
}

/**
 * Result of the aggregate verify operation.
 *
 * Signature drift keeps the envelope shape the legacy
 * `runContractSpaceVerifierSignatureCheck` emitted, but rides the success value
 * as {@link ExecuteDbVerifySuccess.signatureDrift}: the check ran to completion,
 * so drift is a finding for the caller to settle, not a failure to run.
 *
 * On success, the per-space verify results are returned for the CLI to
 * render. When `skipSchema` is true (`--signature-only`), the schema map
 * is empty.
 */
export interface ExecuteDbVerifySuccess {
  readonly schemaResults: ReadonlyMap<string, VerifyDatabaseSchemaResult>;
  /**
   * Live element names no contract space declares, deduplicated and reported
   * once for the whole database (never per space). Strict mode fails on a
   * non-empty list; lenient mode surfaces it informationally.
   */
  readonly unclaimed: readonly string[];
  readonly spaceOrder: readonly string[];
  readonly appSpaceId: string;
  /**
   * Per-space signature drift the verifier found — a hash mismatch, missing
   * invariants, a signature of a space outside the aggregate whose contract the repository does not hold — as the violation envelope. The check
   * completed and this is its verdict, so it rides the success value: callers
   * settle it as a finding, while the failure lane stays reserved for a check
   * that could not run (loader violations, introspection failure).
   */
  readonly signatureDrift: CliStructuredError | null;
  /** Signatures of spaces the project no longer has, which the next command that writes signatures removes. They are not drift. Empty when the signature check was skipped. */
  readonly leftoverSignatures: readonly LeftoverSignature[];
}

export type ExecuteDbVerifyResult = Result<ExecuteDbVerifySuccess, CliStructuredError>;

/**
 * Loader → verifier pipeline shared by `db verify` modes (`full`,
 * `signature-only`, `schema-only`).
 *
 * 1. **Load**: build a {@link import('@internal/migration-tools/aggregate').ContractSpaceAggregate}
 *    from descriptors + on-disk on-disk artefacts. Layout / drift /
 *    integrity / disjointness violations short-circuit with a
 *    structured CLI error.
 * 2. **Read DB state**: signature rows + (when `skipSchema` is `false`)
 *    schema introspection.
 * 3. **Verify**: {@link verifyMigration} returns per-space `signatureCheck` +
 *    per-space `schemaCheck` (each contract space verified against the full schema,
 *    then scoped to its own contract space). Signature drift is returned as the
 *    success value's `signatureDrift` envelope for callers to settle as a
 *    finding. Verify results are returned to the caller verbatim.
 */
export async function executeDbVerify<TFamilyId extends string, TTargetId extends string>(
  options: ExecuteDbVerifyOptions<TFamilyId, TTargetId>,
): Promise<ExecuteDbVerifyResult> {
  const { driver, familyInstance, onProgress, skipSchema, skipSignature } = options;
  const loaded = await buildContractSpaceAggregate(buildLoadInputs(options));
  if (!loaded.ok) return notOk(loaded.failure);
  const aggregate = loaded.value;

  const signaturesBySpaceId = await familyInstance.readAllSignatures({ driver });
  const schemaIntrospection = skipSchema
    ? null
    : await runIntrospection({
        action: 'dbVerify',
        driver,
        familyInstance,
        onProgress,
        contract: collectAggregateNamespaces(aggregate),
      });

  // The subject-granularity + entity-kind classifiers are an injected
  // capability — not every family provides one — detected the same way the
  // other optional per-family capabilities are (`hasSchemaView`, …), never
  // assumed.
  const classifySubjectGranularity = hasSchemaSubjectClassifier(familyInstance)
    ? (issue: SchemaDiffIssue) => familyInstance.classifySubjectGranularity(issue)
    : undefined;
  const classifyEntityKind = hasSchemaSubjectClassifier(familyInstance)
    ? (issue: SchemaDiffIssue) => familyInstance.classifyEntityKind(issue)
    : undefined;

  emitVerifySpan(onProgress, 'spanStart');
  const verifyResult = verifyMigration({
    aggregate,
    signaturesBySpaceId,
    schemaIntrospection,
    mode: options.mode,
    verifySchemaForSpace: createPerSpaceVerifier(options),
    ...ifDefined('classifySubjectGranularity', classifySubjectGranularity),
    ...ifDefined('classifyEntityKind', classifyEntityKind),
  });
  const outside = skipSignature
    ? { leftover: [], orphan: [] }
    : await signaturesOutsideAggregate({
        aggregate,
        signatures: signaturesBySpaceId,
        migrationsDir: options.migrationsDir,
      });
  return finaliseVerifyResult({
    verifyResult,
    aggregate,
    skipSignature,
    outside,
    onProgress,
    migrationsDir: options.migrationsDir,
    signatureLocation: familyInstance.signatureLocation,
    prismaContractSpaceFinding:
      skipSignature || options.prismaContractSpace === undefined
        ? null
        : await prismaContractSpaceFinding(
            options,
            options.prismaContractSpace,
            signaturesBySpaceId.get(PRISMA_CONTRACT_SPACE_ID),
          ),
    invocation: options.invocation,
  });
}

/**
 * What the commands that change the database would do with the Prisma contract space's row, as a finding: nothing at or ahead of the head, `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND` when there is no row or it is behind the head, and `MIGRATION.INSTALLED_SPACE_UNREACHABLE` when this release cannot use it. The application's own signature finding, such as a database with no signature at all, is reported in its place.
 */
async function prismaContractSpaceFinding<TFamilyId extends string, TTargetId extends string>(
  options: ExecuteDbVerifyOptions<TFamilyId, TTargetId>,
  contractSpace: ContractSpace,
  row: ContractSignatureRecord | undefined,
): Promise<CliStructuredError | null> {
  const { driver, familyInstance } = options;
  const ledger = classificationNeedsLedger(contractSpace, row ?? null)
    ? await familyInstance.readLedger({ driver, space: PRISMA_CONTRACT_SPACE_ID })
    : [];
  const position = classifyInstalledSpaceRow({ contractSpace, row: row ?? null, ledger });
  const headRefHash = contractSpace.headRef.hash;
  switch (position.kind) {
    case 'atHead':
    case 'ahead':
      return null;
    case 'behind':
      return errorPrismaContractSpaceBehind({
        why:
          row === undefined
            ? `Prisma has not yet set up the records it keeps for itself in this database, which the installed release keeps at contract ${headRefHash}.`
            : `The records Prisma keeps for itself in this database are at contract ${row.storageHash}, and the installed release keeps them at contract ${headRefHash}.`,
        meta: { spaceId: PRISMA_CONTRACT_SPACE_ID },
      });
    case 'unreachable':
      return errorInstalledSpaceUnreachable({
        spaceId: PRISMA_CONTRACT_SPACE_ID,
        signatureHash: position.signatureHash,
        headRefHash,
        reason: position.reason,
      });
  }
}

function buildLoadInputs<TFamilyId extends string, TTargetId extends string>(
  options: ExecuteDbVerifyOptions<TFamilyId, TTargetId>,
): BuildAggregateInputs<TFamilyId, TTargetId> {
  return {
    targetId: options.targetId,
    migrationsDir: options.migrationsDir,
    appContract: options.contract,
    extensions: options.extensions,
    deserializeContract: (json) => options.familyInstance.deserializeContract(json),
    ...ifDefined('verifySnapshotContent', options.verifySnapshotContent),
  };
}

export async function runIntrospection<TFamilyId extends string, TTargetId extends string>(args: {
  action: ControlActionName;
  driver: ControlDriverInstance<TFamilyId, TTargetId>;
  familyInstance: ControlFamilyInstance<TFamilyId, unknown>;
  onProgress: OnControlProgress | undefined;
  contract: unknown;
}): Promise<unknown> {
  const { action, driver, familyInstance, onProgress, contract } = args;
  onProgress?.({
    action,
    kind: 'spanStart',
    spanId: SPAN_IDS.introspect,
    label: 'Introspecting database schema',
  });
  try {
    const result = await familyInstance.introspect({ driver, contract });
    onProgress?.({
      action,
      kind: 'spanEnd',
      spanId: SPAN_IDS.introspect,
      outcome: 'ok',
    });
    return result;
  } catch (error) {
    onProgress?.({
      action,
      kind: 'spanEnd',
      spanId: SPAN_IDS.introspect,
      outcome: 'error',
    });
    throw error;
  }
}

/**
 * Build the per-space schema callback handed to the aggregate verifier.
 * When `skipSchema` is true the callback short-circuits with a synthetic
 * `ok` result so the verifier still runs the (cheap) schemaCheck loop
 * without invoking the family's verification path.
 */
export function createPerSpaceVerifier<TFamilyId extends string, TTargetId extends string>(
  options: ExecuteDbVerifyOptions<TFamilyId, TTargetId>,
): (
  schema: unknown,
  space: AggregateContractSpace,
  verifyMode: 'strict' | 'lenient',
) => VerifyDatabaseSchemaResult {
  const { skipSchema, familyInstance, frameworkComponents } = options;
  return (schema, space, verifyMode) => {
    if (skipSchema) return buildSkippedSchemaResult(space);
    return familyInstance.verifySchema({
      contract: space.contract(),
      // `familyInstance` is `ControlFamilyInstance<_, unknown>`, so `verifySchema`
      // takes its `TSchemaIR` as `unknown` — the introspected schema passes
      // straight through; the family narrows to its own IR node internally.
      schema,
      strict: verifyMode === 'strict',
      frameworkComponents,
    });
  };
}

function emitVerifySpan(
  onProgress: OnControlProgress | undefined,
  kind: 'spanStart' | 'spanEndOk' | 'spanEndError',
): void {
  if (kind === 'spanStart') {
    onProgress?.({
      action: 'dbVerify',
      kind: 'spanStart',
      spanId: SPAN_IDS.verify,
      label: 'Verifying contract spaces',
    });
    return;
  }
  onProgress?.({
    action: 'dbVerify',
    kind: 'spanEnd',
    spanId: SPAN_IDS.verify,
    outcome: kind === 'spanEndOk' ? 'ok' : 'error',
  });
}

/**
 * Map an {@link VerifierOutput} to the operation's
 * {@link ExecuteDbVerifyResult}, applying the `skipSignature` policy used
 * by the CLI's `--schema-only` mode.
 */
function finaliseVerifyResult(args: {
  verifyResult: VerifierOutput;
  aggregate: {
    readonly app: { readonly spaceId: string };
    readonly extensions: ReadonlyArray<{ readonly spaceId: string }>;
  };
  skipSignature: boolean;
  outside: SignaturesOutsideAggregate;
  onProgress: OnControlProgress | undefined;
  migrationsDir: string;
  signatureLocation: string;
  prismaContractSpaceFinding: CliStructuredError | null;
  invocation: CliInvocation | undefined;
}): ExecuteDbVerifyResult {
  const { verifyResult, aggregate, skipSignature, onProgress, migrationsDir, invocation } = args;
  if (!verifyResult.ok) {
    emitVerifySpan(onProgress, 'spanEndError');
    return notOk(
      new CliStructuredError(
        'MIGRATION.CONTRACT_SPACE_VIOLATION',
        'Aggregate verifier introspection failed',
        {
          why: verifyResult.failure.detail,
          nextActions: [chooseAction('Check database connectivity and the introspection tooling.')],
          docsUrl: 'https://pris.ly/contract-spaces',
        },
      ),
    );
  }
  const signatureDrift = skipSignature
    ? null
    : (mapSignatureCheckFailures(
        aggregate.app.spaceId,
        {
          perSpace: verifyResult.value.signatureCheck.perSpace,
          orphanSignatures: args.outside.orphan,
        },
        migrationsDir,
        invocation,
        args.signatureLocation,
      ) ?? args.prismaContractSpaceFinding);
  emitVerifySpan(onProgress, signatureDrift === null ? 'spanEndOk' : 'spanEndError');
  return ok({
    schemaResults: verifyResult.value.schemaCheck.perSpace,
    unclaimed: verifyResult.value.schemaCheck.unclaimed,
    spaceOrder: [aggregate.app.spaceId, ...aggregate.extensions.map((e) => e.spaceId)],
    appSpaceId: aggregate.app.spaceId,
    signatureDrift,
    leftoverSignatures: args.outside.leftover,
  });
}

function buildSkippedSchemaResult(space: AggregateContractSpace): VerifyDatabaseSchemaResult {
  const contract = space.contract();
  const headRef = requireHeadRef(space);
  const profileHash = castAs<{ profileHash?: string }>(contract).profileHash;
  return {
    ok: true,
    summary: 'Schema verification skipped',
    contract: {
      storageHash: headRef.hash,
      ...(profileHash ? { profileHash } : {}),
    },
    target: { expected: contract.target },
    schema: {
      issues: [],
    },
    timings: { total: 0 },
  };
}

/**
 * Translate per-space signature check failures and orphan signatures into a
 * single CLI structured error envelope. Preserves the legacy code
 * `MIGRATION.CONTRACT_SPACE_VIOLATION` (was emitted by
 * `runContractSpaceVerifierSignatureCheck`).
 */
