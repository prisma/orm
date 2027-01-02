import type { PrismaConfig } from '@internal/config/config-types';
import { ormConfigSection } from '@internal/config-loader';
import type { Contract } from '@internal/contract/types';
import {
  APP_SPACE_ID,
  createControlStack,
  type LeftoverSignature,
  sameContractSignatureHashes,
  type VerifyDatabaseSchemaResult,
} from '@internal/framework-components/control';
import { MigrationToolsError } from '@internal/migration-tools/errors';
import { advanceRef } from '@internal/migration-tools/ref-files';
import { readRef } from '@internal/migration-tools/refs';
import { spaceMigrationDirectory, spaceRefsDirectory } from '@internal/migration-tools/spaces';
import { ifDefined } from '@internal/utils/defined';
import { notOk as notOkResult, ok as okResult, type Result } from '@internal/utils/result';
import type { Block, Presentations, Span, Text, TreeNode } from '@prisma/cli-engine';
import { flag, positional } from '@prisma/cli-engine';
import type { Diagnostic } from '@prisma/cli-engine/protocol';
import { notOk, ok } from '@prisma/cli-engine/protocol';
import { dirname, relative } from 'pathe';
import { createControlClient } from '../../control-api/client';
import { readFailureReportedAsItself } from '../../control-api/operations/caught-errors';
import { resolveContractRefToSnapshot } from '../../control-api/operations/contract-snapshot-resolution';
import {
  type KnownDbSignSpaceOutcome,
  knownDbSignSpaceOutcome,
} from '../../control-api/operations/db-sign';
import {
  advanceRefSafely,
  type ContractIR,
  preflightRefAdvancement,
} from '../../control-api/operations/ref-advancement';
import { shellQuoted } from '../../control-api/statements/statement-flag';
import type { SignatureNotRemovedReport } from '../../control-api/types';
import {
  type CliStructuredError,
  errorAdvanceRefArgConflict,
  errorContractArgConflict,
  errorContractValidationFailed,
  errorSignRefsNotWritten,
  errorSignSpacesNotSigned,
  type UnwrittenRef,
} from '../../utils/cli-errors';
import {
  closeQuietly,
  maskConnectionUrl,
  migrationDirResolutionFor,
} from '../../utils/command-helpers';
import { RECORDED_CONTRACT_REF_FORMS } from '../../utils/contract-ref-forms';
import { contractValidationMeta } from '../../utils/contract-validation-meta';
import { configuredExtensionIdsOf } from '../../utils/leftover-extension';
import { type SnapshotHead, snapshotRewriteAt } from '../../utils/next-actions';
import { type CliInvocation, cliCommand, cliInvocation } from '../../utils/printed-command';
import { defineOrmCommand } from '../define-command';
import { dbFlag } from '../flags';
import { appRefsDirFor, migrationsDirFor } from '../migration/paths';
import { normalizeError } from '../normalize-error';
import { type DbSignOutput, type DbSignSpaceResult, schemaIssueOf } from '../output/db-check';
import { outputSchemaSpecifier } from '../output/schema-files';
import { leftoverSignaturesOf, signaturesNotRemovedOf } from '../output/shapes';
import { prismaContractSpaceAppliedReporter } from '../prisma-contract-space-report';
import { controlProgressReporter } from '../progress';
import { deletedByDbUpdate } from './deleted-by-db-update';
import { leftoverSignatureBlocks } from './migration-blocks';
import { DEFAULT_ADVANCE_REF } from './ref-advancement';
import { createRunRecord } from './run-record';
import {
  databaseRefusedWhy,
  includesDatabaseCapabilitiesNotProvided,
  isRefusingSpaces,
  readEmittedContract,
  requireVerifyConnection,
  type SchemaDriftRecovery,
  schemaDriftNextActions,
  schemaVerdictDiagnostic,
  spacesRefusingDatabase,
  verificationThrow,
} from './verification';

/** What advice prints where the user names the directory of the last migration the database applied. */
const MIGRATION_DIRECTORY_PLACEHOLDER = '<migration directory>';

const CONTRACT_REF_BRIEF = `Contract reference (${RECORDED_CONTRACT_REF_FORMS})`;

interface AdvancedRef {
  readonly space: string;
  readonly name: string;
  readonly hash: string;
}

const NO_PREVIOUS_HASH_CODES: ReadonlySet<string> = new Set([
  'MIGRATION.UNKNOWN_REF',
  'MIGRATION.INVALID_REF_FILE',
  'MIGRATION.INVALID_REF_NAME',
]);

/**
 * The hash the ref held before the signature, read from that one ref file so a
 * corrupt sibling cannot fail a signature already written.
 */
async function previousRefHash(refsDir: string, name: string): Promise<string | undefined> {
  try {
    return (await readRef(refsDir, name)).hash;
  } catch (error) {
    if (MigrationToolsError.is(error) && NO_PREVIOUS_HASH_CODES.has(error.code)) {
      return undefined;
    }
    throw error;
  }
}

interface DbSignDocument {
  readonly summary: string;
  readonly spaces: readonly SignedOutcome[];
  readonly advancedRefs: readonly AdvancedRef[];
  readonly removedSignatures: readonly LeftoverSignature[];
  readonly signaturesNotRemoved: readonly SignatureNotRemovedReport[];
}

/** The contract that was signed, as the bytes the snapshot store keeps. */
interface SignedContractSource {
  readonly json: Record<string, unknown>;
  readonly jsonPath: string;
}

function headerBlock(inputs: {
  readonly contract: string;
  readonly database: string | undefined;
}): Block {
  return {
    kind: 'fields',
    rail: true,
    rows: [
      { label: 'contract', value: inputs.contract },
      ...(inputs.database === undefined ? [] : [{ label: 'database', value: inputs.database }]),
    ],
  };
}

function hashSpans(hash: string, previousHash: string | undefined): readonly Span[] {
  return [
    { text: hash, tone: 'identifier' },
    ...(previousHash === undefined
      ? []
      : [
          { text: ' (was ', tone: 'muted' as const },
          { text: previousHash, tone: 'identifier' as const },
          { text: ')', tone: 'muted' as const },
        ]),
  ];
}

type SignedOutcome = Extract<
  KnownDbSignSpaceOutcome,
  { readonly status: 'created' | 'updated' | 'unchanged' }
>;

function spaceNode(outcome: SignedOutcome): TreeNode {
  switch (outcome.status) {
    case 'created':
      return {
        label: [
          { text: `${outcome.space}: signed ` },
          { text: outcome.contract.storageHash, tone: 'identifier' },
          { text: ' (no contract signature before)', tone: 'muted' },
        ],
        status: 'ok',
      };
    case 'updated':
      return {
        label: [
          { text: `${outcome.space}: signed ` },
          ...hashSpans(outcome.contract.storageHash, outcome.previous.storageHash),
        ],
        status: 'ok',
      };
    case 'unchanged':
      return {
        label: [
          { text: `${outcome.space}: unchanged, already signed with ` },
          { text: outcome.contract.storageHash, tone: 'identifier' },
        ],
        status: 'ok',
      };
  }
}

function isSigned(outcome: KnownDbSignSpaceOutcome): outcome is SignedOutcome {
  return (
    outcome.status === 'created' || outcome.status === 'updated' || outcome.status === 'unchanged'
  );
}

function quotedList(spaces: readonly KnownDbSignSpaceOutcome[]): string {
  return spaces.map((outcome) => `"${outcome.space}"`).join(', ');
}

function failedSchemaOf(outcome: KnownDbSignSpaceOutcome): VerifyDatabaseSchemaResult | undefined {
  if (outcome.status === 'failed') return outcome.schema;
  if (outcome.status === 'missing-invariants') return outcome.schema;
  return undefined;
}

function refusedForDatabaseCapabilities(outcome: KnownDbSignSpaceOutcome): boolean {
  const schema = failedSchemaOf(outcome);
  return schema !== undefined && includesDatabaseCapabilitiesNotProvided(schema.schema.issues);
}

function failsSchema(outcome: KnownDbSignSpaceOutcome): boolean {
  return failedSchemaOf(outcome) !== undefined && !refusedForDatabaseCapabilities(outcome);
}

function signSummary(spaces: readonly KnownDbSignSpaceOutcome[]): string {
  const failed = spaces.filter(failsSchema);
  const lacking = spaces.filter(refusedForDatabaseCapabilities);
  const conflicts = spaces.filter((outcome) => outcome.status === 'conflict');
  const refused = spaces.filter((outcome) => outcome.status === 'missing-invariants');
  if (
    failed.length === 0 &&
    lacking.length === 0 &&
    conflicts.length === 0 &&
    refused.length === 0
  ) {
    return 'Database signed';
  }
  const signed = spaces.filter(isSigned);
  const problems = [
    ...(refused.length === 0
      ? []
      : [
          `${refused.length === 1 ? 'space' : 'spaces'} ${quotedList(refused)} ${refused.length === 1 ? 'requires invariants its contract signature does' : 'require invariants their contract signatures do'} not record`,
        ]),
    ...(lacking.length === 0
      ? []
      : [
          `the database does not provide what the contract requires for ${lacking.length === 1 ? 'space' : 'spaces'} ${quotedList(lacking)}`,
        ]),
    ...(failed.length === 0
      ? []
      : [
          `Database schema does not satisfy contract for ${failed.length === 1 ? 'space' : 'spaces'} ${quotedList(failed)}`,
        ]),
    ...(conflicts.length === 0
      ? []
      : [
          `${conflicts.length === 1 ? 'contract signature of space' : 'contract signatures of spaces'} ${quotedList(conflicts)} changed while db sign ran`,
        ]),
  ].join('; ');
  const signedText = signed.length === 0 ? 'signed nothing' : `signed ${quotedList(signed)}`;
  return `${problems.charAt(0).toUpperCase()}${problems.slice(1)}; ${signedText}`;
}

/** The arguments of `db sign` that change what it signs or where, which a re-run repeats. */
function signRerunArgs(args: {
  readonly contractRef: string | undefined;
  readonly advanceRef: string | undefined;
  readonly noAdvanceRef: boolean;
  readonly force: boolean;
}): readonly string[] {
  return [
    ...(args.contractRef === undefined ? [] : ['--contract', shellQuoted(args.contractRef)]),
    ...(args.advanceRef === undefined ? [] : ['--advance-ref', shellQuoted(args.advanceRef)]),
    ...(args.noAdvanceRef ? ['--no-advance-ref'] : []),
    ...(args.force ? ['--force'] : []),
  ];
}

/** The `db sign` command that runs this one again, with the arguments the user gave. */
function rerunCommand(invocation: CliInvocation): string {
  return cliCommand(invocation, 'db sign', invocation.rerunArgs ?? []);
}

function signatureConflictDiagnostic(
  outcome: Extract<KnownDbSignSpaceOutcome, { readonly status: 'conflict' }>,
  rerun: string,
): Diagnostic {
  const { expected, found } = outcome;
  const changedBack = expected !== null && sameContractSignatureHashes(found, expected);
  return {
    code: 'MIGRATION.CONCURRENT_CHANGE',
    severity: 'error',
    summary: `Contract signature of space "${outcome.space}" changed while db sign ran`,
    why: changedBack
      ? 'Another process changed the contract signature and changed it back while db sign was writing it, so db sign did not sign the space.'
      : `Another process, such as migrate, changed the contract signature from ${expected?.storageHash ?? 'no signature'} to ${found?.storageHash ?? 'no signature'} after db sign read it, so db sign did not sign the space.`,
    nextActions: [
      {
        kind: 'run-command',
        label: 'Sign again once the other process has finished',
        command: rerun,
      },
    ],
    meta: {
      reason: changedBack ? 'signatureChanged' : 'storageHash',
      spaceId: outcome.space,
      expectedStorageHash: expected?.storageHash ?? null,
      foundStorageHash: found?.storageHash ?? null,
      destinationStorageHash: outcome.contract.storageHash,
    },
  };
}

function missingInvariantsDiagnostic(
  outcome: Extract<KnownDbSignSpaceOutcome, { readonly status: 'missing-invariants' }>,
  inputs: { readonly migrate: string; readonly refusingSpaces: readonly string[] },
): Diagnostic {
  const missing = outcome.missingInvariants.map((id) => `"${id}"`).join(', ');
  const required =
    outcome.missingInvariants.length === 1
      ? `the invariant ${missing}, which the database's contract signature does not record`
      : `the invariants ${missing}, which the database's contract signature does not record`;
  const others = inputs.refusingSpaces.filter((space) => space !== outcome.space);
  const refusal = refusedForDatabaseCapabilities(outcome)
    ? databaseRefusedWhy('this space')
    : isRefusingSpaces(others)
      ? databaseRefusedWhy(others)
      : undefined;
  return {
    code: 'MIGRATION.SIGN_INVARIANTS_MISSING',
    severity: 'error',
    summary: `Space "${outcome.space}" requires invariants its contract signature does not record`,
    why: `The head ref of space "${outcome.space}" requires ${required}. An invariant records that a migration ran, and \`db sign\` never runs migrations, so it did not sign this space.${refusal === undefined ? '' : ` ${refusal}`}`,
    nextActions:
      refusal === undefined
        ? [
            {
              kind: 'run-command',
              label: 'Run the migrations that provide the invariants, then sign again',
              command: inputs.migrate,
            },
          ]
        : [],
    meta: { spaceId: outcome.space, missingInvariants: outcome.missingInvariants },
  };
}

function advancedRefSpans(
  advanced: AdvancedRef & { readonly previousHash: string | undefined },
): Text {
  const subject =
    advanced.space === APP_SPACE_ID
      ? `Advanced ref "${advanced.name}" → `
      : `Advanced ref "${advanced.name}" of space "${advanced.space}" → `;
  return [{ text: subject }, ...hashSpans(advanced.hash, advanced.previousHash)];
}

function hashesOf(
  hashes: { readonly storageHash: string; readonly profileHash?: string } | null | undefined,
) {
  return hashes === null || hashes === undefined
    ? undefined
    : { storageHash: hashes.storageHash, ...ifDefined('profileHash', hashes.profileHash) };
}

/** How one space ended: a space that was not signed carries what stopped it. */
function spaceResultOf(outcome: KnownDbSignSpaceOutcome): DbSignSpaceResult {
  const base = {
    spaceId: outcome.space,
    outcome: outcome.status,
    contract: {
      storageHash: outcome.contract.storageHash,
      ...ifDefined('profileHash', outcome.contract.profileHash),
    },
  };
  switch (outcome.status) {
    case 'created':
    case 'unchanged':
      return base;
    case 'updated':
      return { ...base, ...ifDefined('previous', hashesOf(outcome.previous)) };
    case 'failed':
      return { ...base, issues: outcome.schema.schema.issues.map(schemaIssueOf) };
    case 'missing-invariants':
      return {
        ...base,
        missingInvariants: [...outcome.missingInvariants],
        ...ifDefined('issues', outcome.schema?.schema.issues.map(schemaIssueOf)),
      };
    case 'conflict':
      return {
        ...base,
        reason: outcome.reason,
        ...ifDefined('expected', hashesOf(outcome.expected)),
        ...ifDefined('found', hashesOf(outcome.found)),
      };
  }
}

/** A signed space as the result reports it. */
function signedSpaceOf(result: DbSignSpaceResult): DbSignOutput['spaces'][number] {
  return {
    spaceId: result.spaceId,
    outcome: result.outcome,
    contract: result.contract,
    ...ifDefined('previous', result.previous),
  };
}

function signPresentations(inputs: {
  readonly document: DbSignDocument;
  readonly output: DbSignOutput;
  readonly advanced:
    | readonly (AdvancedRef & { readonly previousHash: string | undefined })[]
    | null;
  readonly header: Block;
  readonly configuredExtensionIds: ReadonlySet<string>;
  readonly invocation: CliInvocation;
}): Presentations {
  const { document } = inputs;
  return {
    stdout: () =>
      document.spaces.map((space) => [space.space, space.status, space.contract.storageHash]),
    next: () => [],
    human: (): readonly Block[] => [
      inputs.header,
      { kind: 'tree', roots: document.spaces.map(spaceNode) },
      { kind: 'summary', status: 'ok', text: document.summary },
      ...leftoverSignatureBlocks(
        document.removedSignatures,
        'removed',
        inputs.configuredExtensionIds,
        inputs.invocation,
      ),
      ...leftoverSignatureBlocks(
        document.signaturesNotRemoved,
        'not removed after sign',
        inputs.configuredExtensionIds,
        inputs.invocation,
      ),
      ...(inputs.advanced === null
        ? [
            {
              kind: 'summary' as const,
              status: 'info' as const,
              tone: 'muted' as const,
              text: `Left ref "${DEFAULT_ADVANCE_REF}" untouched (--no-advance-ref)`,
            },
          ]
        : inputs.advanced.map((advanced) => ({
            kind: 'summary' as const,
            status: 'ok' as const,
            text: advancedRefSpans(advanced),
          }))),
    ],
    json: () => inputs.output,
  };
}

function hydrateContract(
  config: PrismaConfig,
  json: unknown,
  path: string,
  snapshot:
    | { readonly head: SnapshotHead | undefined; readonly invocation: CliInvocation }
    | undefined,
): Result<Contract, CliStructuredError> {
  try {
    return okResult(config.family.create(createControlStack(config)).deserializeContract(json));
  } catch (error) {
    const asItself = readFailureReportedAsItself(error, path);
    if (asItself !== undefined) return notOkResult(asItself);
    return notOkResult(
      errorContractValidationFailed(
        `Contract at ${path} failed to deserialize: ${error instanceof Error ? error.message : String(error)}`,
        {
          where: { path },
          meta: contractValidationMeta(error),
          ...(snapshot === undefined
            ? {}
            : {
                artifact: 'snapshot' as const,
                ...(snapshot.head === undefined
                  ? {}
                  : {
                      rewrittenBy: snapshotRewriteAt(
                        snapshot.head,
                        relative(process.cwd(), dirname(path)),
                        snapshot.invocation,
                      ),
                    }),
              }),
        },
      ),
    );
  }
}

/**
 * Writes the named ref of an extension space. Its contract snapshot is already in the store: the aggregate read the space's contract from it.
 */
async function advanceExtensionRef(args: {
  readonly migrationsDir: string;
  readonly space: string;
  readonly name: string;
  readonly hash: string;
}): Promise<Result<void, CliStructuredError>> {
  const refsDir = spaceRefsDirectory(spaceMigrationDirectory(args.migrationsDir, args.space));
  try {
    await advanceRef(refsDir, args.name, args.hash);
    return okResult(undefined);
  } catch (error) {
    if (MigrationToolsError.is(error)) {
      return notOkResult(error);
    }
    throw error;
  }
}

/**
 * Writes one signed space's ref, and the app space's contract snapshot, after the signatures are written. Any failure is returned as its message, so one ref that cannot be written does not stop the others.
 */
async function advanceSignedSpaceRef(args: {
  readonly migrationsDir: string;
  readonly appRefsDir: string;
  readonly space: string;
  readonly name: string;
  readonly hash: string;
  readonly contractIR: ContractIR;
}): Promise<Result<string | undefined, { readonly reason: string; readonly cause: unknown }>> {
  const isApp = args.space === APP_SPACE_ID;
  const refsDir = isApp
    ? args.appRefsDir
    : spaceRefsDirectory(spaceMigrationDirectory(args.migrationsDir, args.space));
  try {
    const previousHash = await previousRefHash(refsDir, args.name);
    const written = isApp
      ? await advanceRefSafely({
          refsDir,
          migrationsDir: args.migrationsDir,
          name: args.name,
          hash: args.hash,
          contractIR: args.contractIR,
        })
      : await advanceExtensionRef({
          migrationsDir: args.migrationsDir,
          space: args.space,
          name: args.name,
          hash: args.hash,
        });
    return written.ok
      ? okResult(previousHash)
      : notOkResult({ reason: written.failure.message, cause: written.failure });
  } catch (error) {
    return notOkResult({
      reason: error instanceof Error ? error.message : String(error),
      cause: error,
    });
  }
}

/**
 * Builds the command with its control-client factory injected, so tests mount
 * the same tree over a fake client instead of mocking the client module.
 */
export function createDbSignCommand(
  createClient: typeof createControlClient = createControlClient,
) {
  return defineOrmCommand({
    help: {
      summary: 'Sign the database with your contract so you can safely run queries',
      description:
        'Verifies that your database schema satisfies the emitted contract and the\n' +
        'contract of every extension that ships one, and writes or updates the\n' +
        'contract signature of each that does. A contract signature records that\n' +
        'this database instance is aligned with a specific contract version.\n' +
        'Idempotent. After signing, the db ref of each signed space is advanced to\n' +
        'its contract; pass --no-advance-ref to sign without touching any ref,\n' +
        'which is what a CI or deployment pipeline usually wants.\n' +
        'Exit codes: 0 = every space signed. 2 = the command could not run\n' +
        '(unresolvable contract reference, no emitted contract, unreachable\n' +
        'database), it signed the database but could not write every ref, or it\n' +
        'left a space unsigned: its schema failed verification,\n' +
        'its signature changed while db sign ran,\n' +
        'or it requires invariants its contract signature does not record,\n' +
        'which db migrate provides. The other spaces are still signed.\n' +
        '--force signs a database whose change policy permits only migrations.\n' +
        'It overrides only that refusal: the schema is still verified against\n' +
        "every contract, and the database's recorded policies stay as they are.",
      examples: [
        'db sign',
        'db sign --db $DATABASE_URL',
        'db sign production --db $DATABASE_URL',
        'db sign --contract production --db $DATABASE_URL',
        'db sign --db $DATABASE_URL --advance-ref production',
        'db sign --db $DATABASE_URL --no-advance-ref',
      ],
    },
    outputSchema: outputSchemaSpecifier('db sign'),
    args: {
      positionals: {
        contract: positional.optionalString({
          brief: CONTRACT_REF_BRIEF,
          placeholder: 'contract',
        }),
      },
      flags: {
        db: dbFlag,
        contract: flag.string({ brief: CONTRACT_REF_BRIEF, placeholder: 'contract' }),
        advanceRef: flag.string({
          brief: 'Advance the named ref to the post-command contract hash',
          placeholder: 'name',
        }),
        noAdvanceRef: flag.boolean({
          brief: 'Sign without advancing any ref (no ref file or snapshot is written)',
        }),
        force: flag.boolean({
          brief:
            "Sign even if the database's change policy permits only migrations; the schema is still verified and the policies are kept",
        }),
      },
    },
    needs: { config: ormConfigSection },
    handler: async (args, ctx) => {
      const positionalContract = args.positionals.contract;
      const flagContract = args.flags.contract;
      if (positionalContract !== undefined && flagContract !== undefined) {
        return notOk(
          normalizeError(
            errorContractArgConflict({ positional: positionalContract, flag: flagContract }),
          ),
        );
      }
      const contractRef = positionalContract ?? flagContract;
      if (args.flags.noAdvanceRef && args.flags.advanceRef !== undefined) {
        return notOk(
          normalizeError(errorAdvanceRefArgConflict({ advanceRef: args.flags.advanceRef })),
        );
      }

      const emitted = await readEmittedContract({
        config: ctx.config,
        cwd: ctx.cwd,
        commandName: 'db sign',
      });
      if (!emitted.ok) {
        return notOk(emitted.failure);
      }

      const migrationsDir = migrationsDirFor(ctx.config);
      let contract: Contract = emitted.value.contract;
      let signedSource: SignedContractSource;
      if (contractRef !== undefined) {
        const resolvedRef = await resolveContractRefToSnapshot({
          config: ctx.config,
          migrationsDir,
          migrationDirResolution: migrationDirResolutionFor(ctx.config, ctx.cwd),
          refInput: contractRef,
          argument: 'the contract argument',
          contractPathAbsolute: emitted.value.path,
          fallbackToEmitted: true,
        });
        if (!resolvedRef.ok) {
          return notOk(normalizeError(resolvedRef.failure));
        }
        const hydrated = hydrateContract(
          ctx.config,
          resolvedRef.value.contractJson,
          resolvedRef.value.contractJsonPath,
          resolvedRef.value.source === 'snapshot'
            ? {
                head:
                  resolvedRef.value.hash === emitted.value.contract.storage.storageHash
                    ? {
                        spaceId: APP_SPACE_ID,
                        reachedByMigration: true,
                      }
                    : undefined,
                invocation: cliInvocation(ctx, args.flags.db),
              }
            : undefined,
        );
        if (!hydrated.ok) {
          return notOk(normalizeError(hydrated.failure));
        }
        contract = hydrated.value;
        signedSource = {
          json: resolvedRef.value.contractJson,
          jsonPath: resolvedRef.value.contractJsonPath,
        };
      } else {
        signedSource = { json: emitted.value.json, jsonPath: emitted.value.path };
      }

      const client = createClient({
        family: ctx.config.family,
        target: ctx.config.target,
        adapter: ctx.config.adapter,
        ...ifDefined('driver', ctx.config.driver),
        extensions: ctx.config.extensions ?? [],
      });

      const refName = args.flags.noAdvanceRef
        ? null
        : (args.flags.advanceRef ?? DEFAULT_ADVANCE_REF);
      let advancement: { readonly name: string; readonly contractIR: ContractIR } | null = null;
      if (refName !== null) {
        const preflight = await preflightRefAdvancement({
          name: refName,
          contractJson: signedSource.json,
          contractJsonPath: signedSource.jsonPath,
          config: ctx.config,
          client,
        });
        if (!preflight.ok) {
          return notOk(normalizeError(preflight.failure));
        }
        advancement = { name: refName, contractIR: preflight.value };
      }

      const connection = requireVerifyConnection({
        config: ctx.config,
        db: args.flags.db,
        commandLine: 'db sign',
      });
      if (!connection.ok) {
        return notOk(connection.failure);
      }
      const dbConnection = connection.value;
      const invocation: CliInvocation = {
        ...cliInvocation(ctx, args.flags.db),
        rerunArgs: signRerunArgs({
          contractRef,
          advanceRef: args.flags.advanceRef,
          noAdvanceRef: args.flags.noAdvanceRef,
          force: args.flags.force,
        }),
      };
      const rerun = rerunCommand(invocation);

      const header = headerBlock({
        contract: contractRef ?? emitted.value.displayPath,
        database: typeof dbConnection === 'string' ? maskConnectionUrl(dbConnection) : undefined,
      });

      const run = createRunRecord();
      try {
        const signed = await client.dbSign({
          contract,
          migrationsDir,
          invocation,
          connection: dbConnection,
          force: args.flags.force,
          onPrismaContractSpaceApplied: prismaContractSpaceAppliedReporter(ctx.report, run),
          onProgress: controlProgressReporter(ctx.report),
        });
        if (!signed.ok) {
          return notOk(run.failure(normalizeError(signed.failure)));
        }
        const spaces = signed.value.spaces.map(knownDbSignSpaceOutcome);

        const advanced: (AdvancedRef & { readonly previousHash: string | undefined })[] = [];
        const unwritten: (UnwrittenRef & { readonly cause: unknown })[] = [];
        if (advancement !== null) {
          for (const outcome of spaces) {
            if (!isSigned(outcome)) continue;
            const ref = {
              space: outcome.space,
              name: advancement.name,
              hash: outcome.contract.storageHash,
            };
            const written = await advanceSignedSpaceRef({
              ...ref,
              migrationsDir,
              appRefsDir: appRefsDirFor(ctx.config),
              contractIR: advancement.contractIR,
            });
            if (written.ok) {
              advanced.push({ ...ref, previousHash: written.value });
            } else {
              unwritten.push({ ...ref, ...written.failure });
            }
          }
        }
        const migrate = cliCommand(cliInvocation(ctx, args.flags.db), 'db migrate');
        const changePolicy = signed.value.changePolicy;
        const recovery: SchemaDriftRecovery = changePolicy.includes('reconcile')
          ? { kind: 'db-update' }
          : {
              kind: 'migrations',
              signEarlier: cliCommand(cliInvocation(ctx, args.flags.db), 'db sign', [
                MIGRATION_DIRECTORY_PLACEHOLDER,
                ...signRerunArgs({
                  contractRef: undefined,
                  advanceRef: args.flags.advanceRef,
                  noAdvanceRef: args.flags.noAdvanceRef,
                  force: args.flags.force,
                }),
              ]),
            };
        const refusing = spacesRefusingDatabase(
          spaces.map(
            (outcome) => [outcome.space, failedSchemaOf(outcome)?.schema.issues ?? []] as const,
          ),
        );
        const databaseRefused = refusing.length > 0;
        const app = spaces.find((outcome) => outcome.space === APP_SPACE_ID);
        const appSchema = app === undefined ? undefined : failedSchemaOf(app)?.schema;
        const deleted =
          recovery.kind === 'db-update'
            ? deletedByDbUpdate({
                contract,
                issues: appSchema?.issues ?? [],
                warnings: appSchema?.warnings?.issues ?? [],
              })
            : { issues: [], warnings: [] };
        const verdictDiagnostic = (space: string, schema: VerifyDatabaseSchemaResult) =>
          schemaVerdictDiagnostic({
            result: schema,
            space,
            refusingSpaces: refusing.filter((other) => other !== space),
            deletedWarnings: deleted.warnings,
            nextActions: schemaDriftNextActions({
              verb: 'sign',
              contractRef,
              issues: schema.schema.issues,
              recovery,
              databaseRefused,
              dbUpdateDeletes: deleted.issues.length + deleted.warnings.length > 0,
              dbUpdateChangesNothing: false,
              invocation: cliInvocation(ctx, args.flags.db),
            }),
          });
        const diagnostics: Diagnostic[] = spaces.flatMap((outcome) => {
          switch (outcome.status) {
            case 'failed':
              return [verdictDiagnostic(outcome.space, outcome.schema)];
            case 'conflict':
              return [signatureConflictDiagnostic(outcome, rerun)];
            case 'missing-invariants':
              return [
                missingInvariantsDiagnostic(outcome, { migrate, refusingSpaces: refusing }),
                ...(outcome.schema === undefined
                  ? []
                  : [verdictDiagnostic(outcome.space, outcome.schema)]),
              ];
            default:
              return [];
          }
        });
        if (unwritten.length > 0) {
          return notOk(
            run.failure(
              normalizeError(
                errorSignRefsNotWritten({
                  signedSpaces: spaces.filter(isSigned).map((outcome) => outcome.space),
                  failedSpaces: spaces
                    .filter((outcome) => outcome.status === 'failed' && failsSchema(outcome))
                    .map((outcome) => outcome.space),
                  lackingSpaces: spaces
                    .filter(refusedForDatabaseCapabilities)
                    .map((outcome) => outcome.space),
                  conflictSpaces: spaces
                    .filter((outcome) => outcome.status === 'conflict')
                    .map((outcome) => outcome.space),
                  refusedSpaces: spaces.flatMap((outcome) =>
                    outcome.status === 'missing-invariants'
                      ? [{ space: outcome.space, missingInvariants: outcome.missingInvariants }]
                      : [],
                  ),
                  unwrittenRefs: unwritten.map(({ space, name, hash, reason }) => ({
                    space,
                    name,
                    hash,
                    reason,
                  })),
                  advancedRefs: advanced.map(({ space, name, hash }) => ({ space, name, hash })),
                  rerunCommand: rerun,
                  migrateCommand: databaseRefused ? undefined : migrate,
                  diagnostics,
                  cause: unwritten[0]?.cause,
                }),
              ),
            ),
          );
        }

        const advancedRefs = advanced.map(({ space, name, hash }) => ({
          spaceId: space,
          name,
          hash,
        }));
        const results = spaces.map(spaceResultOf);
        if (spaces.some((outcome) => !isSigned(outcome))) {
          return notOk(
            run.failure(
              normalizeError(
                errorSignSpacesNotSigned({
                  summary: signSummary(spaces),
                  spaces: results,
                  advancedRefs,
                  diagnostics,
                }),
              ),
            ),
          );
        }
        const document: DbSignDocument = {
          summary: signSummary(spaces),
          spaces: spaces.filter(isSigned),
          advancedRefs: advanced.map(({ space, name, hash }) => ({ space, name, hash })),
          removedSignatures: signed.value.removedSignatures,
          signaturesNotRemoved: signed.value.signaturesNotRemoved,
        };
        const output: DbSignOutput = {
          spaces: results.map(signedSpaceOf),
          advancedRefs,
          ...ifDefined('removedSignatures', leftoverSignaturesOf(signed.value.removedSignatures)),
          ...ifDefined(
            'signaturesNotRemoved',
            signaturesNotRemovedOf(signed.value.signaturesNotRemoved),
          ),
        };
        return ok(
          ctx.present(
            {
              data: output,
              ...(diagnostics.length === 0 ? {} : { diagnostics }),
            },
            signPresentations({
              invocation: cliInvocation(ctx, args.flags.db),
              configuredExtensionIds: configuredExtensionIdsOf(ctx.config.extensions),
              document,
              output,
              advanced: advancement === null ? null : advanced,
              header,
            }),
          ),
        );
      } catch (error) {
        return notOk(
          run.failure(
            verificationThrow({ error, commandLine: 'db sign', connection: dbConnection }),
          ),
        );
      } finally {
        await closeQuietly(client);
      }
    },
  });
}
