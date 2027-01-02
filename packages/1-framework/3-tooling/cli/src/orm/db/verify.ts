import { ormConfigSection } from '@internal/config-loader';
import type { Contract } from '@internal/contract/types';
import type {
  LeftoverSignature,
  VerifyDatabaseResult,
  VerifyDatabaseSchemaResult,
} from '@internal/framework-components/control';
import {
  issueLabel,
  issueOutcome,
  VERIFY_CODE_SIGNATURE_MISMATCH,
  VERIFY_CODE_SIGNATURE_MISSING,
  VERIFY_CODE_TARGET_MISMATCH,
} from '@internal/framework-components/control';
import { ifDefined } from '@internal/utils/defined';
import type { Block, Presentations } from '@prisma/cli-engine';
import { flag, noDataLines } from '@prisma/cli-engine';
import type { Diagnostic, Result } from '@prisma/cli-engine/protocol';
import { CliStructuredError, notOk, ok } from '@prisma/cli-engine/protocol';
import { createControlClient } from '../../control-api/client';
import type { DbVerifyMode } from '../../control-api/types';
import {
  ActionableCliError,
  errorRuntime,
  errorSignatureMismatch,
  errorSignatureMissing,
  errorTargetMismatch,
} from '../../utils/cli-errors';
import {
  type CombinedVerifyResult,
  combineVerifyResults,
} from '../../utils/combine-verify-results';
import { closeQuietly, maskConnectionUrl } from '../../utils/command-helpers';
import type { DbVerifyReport } from '../../utils/formatters/verify';
import {
  byLeftoverExtensionKind,
  configuredExtensionIdsOf,
  leftoverExtensionClause,
} from '../../utils/leftover-extension';
import { chooseAction } from '../../utils/next-actions';
import { type CliInvocation, cliCommand, cliInvocation } from '../../utils/printed-command';
import { defineOrmCommand } from '../define-command';
import { dbFlag } from '../flags';
import { migrationsDirFor } from '../migration/paths';
import { normalizeError } from '../normalize-error';
import { type DbVerifyOutput, spaceSchemaOf } from '../output/db-check';
import { outputSchemaSpecifier } from '../output/schema-files';
import { leftoverSignaturesOf, type TargetOutput, targetOf } from '../output/shapes';
import { controlProgressReporter } from '../progress';
import { deletedByDbUpdate } from './deleted-by-db-update';
import {
  readEmittedContract,
  requireVerifyConnection,
  schemaDriftNextActions,
  schemaFindingBlocks,
  schemaVerdictDiagnostic,
  spacesRefusingDatabase,
  verificationThrow,
} from './verification';

/**
 * Verification ran and the database does not match the contract. The run did
 * the job it was asked to do, so this is a completed settlement carrying
 * diagnostics rather than an error.
 */
const FINDINGS_EXIT_CODE = 4;

/**
 * The verify document, which reports a failed verdict in the same shape.
 * `unclaimed` is absent on a run that never looked for unclaimed elements —
 * an empty array there would read as "none found".
 */
type DbVerifyDocument = DbVerifyReport & {
  readonly ok: boolean;
};

/** The schema-verify document `--schema-only` and the drift branch report. */
type SchemaVerifyDocument = CombinedVerifyResult['result'] & {
  readonly unclaimed: readonly string[];
};

function errorInvalidVerifyMode(options: {
  readonly why: string;
  readonly choose: string;
}): CliStructuredError {
  return new CliStructuredError('CLI.INVALID_VERIFY_MODE', 'Invalid verify mode', {
    why: options.why,
    nextActions: [{ kind: 'user-choice', label: options.choose }],
    docsUrl: 'https://pris.ly/db-verify',
  });
}

function resolveMode(flags: {
  readonly signatureOnly: boolean;
  readonly schemaOnly: boolean;
  readonly strict: boolean;
}): Result<DbVerifyMode, CliStructuredError> {
  if (flags.signatureOnly && flags.schemaOnly) {
    return notOk(
      errorInvalidVerifyMode({
        why: '`--signature-only` and `--schema-only` cannot be used together',
        choose:
          'Choose one mode: omit both to check the contract signature and schema, use `--signature-only` to check only the contract signature, or use `--schema-only` to check only the live schema.',
      }),
    );
  }
  if (flags.signatureOnly && flags.strict) {
    return notOk(
      errorInvalidVerifyMode({
        why: '`--strict` requires schema verification, but `--signature-only` skips it',
        choose:
          'Remove `--strict`, or use `db verify` / `db verify --schema-only` when you want to check the live schema in strict mode.',
      }),
    );
  }
  if (flags.schemaOnly) {
    return ok('schema-only');
  }
  return ok(flags.signatureOnly ? 'signature-only' : 'full');
}

function modeLabel(mode: DbVerifyMode, strict: boolean): string {
  if (mode === 'signature-only') {
    return 'signature only';
  }
  const strictness = strict ? 'strict' : 'tolerant';
  return mode === 'schema-only'
    ? `schema only (${strictness})`
    : `full (signature + schema, ${strictness})`;
}

function commandLine(mode: DbVerifyMode, strict: boolean): string {
  return [
    'db verify',
    ...(mode === 'signature-only' ? ['--signature-only'] : []),
    ...(mode === 'schema-only' ? ['--schema-only'] : []),
    ...(strict ? ['--strict'] : []),
  ].join(' ');
}

/** The signature verdict as a finding, keeping the code the commander raised. */
function signatureFindingDiagnostic(
  result: VerifyDatabaseResult,
  invocation: CliInvocation,
): Diagnostic {
  const { ok: _ok, ...diagnostic } = normalizeError(
    signatureFindingError(result, invocation),
  ).toEnvelope();
  return diagnostic;
}

/**
 * The aggregate verifier's per-space signature drift as a finding on a completed
 * run, keeping the `MIGRATION.CONTRACT_SPACE_VIOLATION` envelope it was
 * raised with.
 */
function signatureDriftDiagnostic(drift: unknown): Diagnostic {
  const { ok: _ok, ...diagnostic } = normalizeError(drift).toEnvelope();
  return diagnostic;
}

function signatureFindingError(result: VerifyDatabaseResult, invocation: CliInvocation) {
  if (result.code === VERIFY_CODE_SIGNATURE_MISSING) {
    return errorSignatureMissing();
  }
  if (result.code === VERIFY_CODE_SIGNATURE_MISMATCH) {
    const storageMatch = result.signature?.storageHash === result.contract.storageHash;
    if (!storageMatch) {
      return errorStorageHashMismatch(
        {
          expected: result.contract.storageHash,
          ...ifDefined('actual', result.signature?.storageHash),
        },
        invocation,
      );
    }
    const profileMatch =
      !result.contract.profileHash || result.signature?.profileHash === result.contract.profileHash;
    if (!profileMatch) {
      return errorProfileHashMismatch(
        {
          ...ifDefined('expected', result.contract.profileHash),
          ...ifDefined('actual', result.signature?.profileHash),
        },
        invocation,
      );
    }
    return errorSignatureMismatch({
      ...ifDefined('expected', result.contract.profileHash),
      ...ifDefined('actual', result.signature?.profileHash),
    });
  }
  if (result.code === VERIFY_CODE_TARGET_MISMATCH) {
    return errorTargetMismatch(result.target.expected, result.target.actual ?? 'unknown');
  }
  return errorRuntime('CONTRACT.VERIFY_FAILED', result.summary, {
    why: 'Verification failed',
    fix: 'Check contract and database state',
  });
}

/**
 * The database is signed with another contract's storage hash. `db verify` does not read the database's change policy, so each way forward is a choice that says when it applies, not a command to run.
 */
function errorStorageHashMismatch(
  hashes: {
    readonly expected: string;
    readonly actual?: string;
  },
  invocation: CliInvocation,
): ActionableCliError {
  const choices = [
    `If migrations on disk lead from the database's contract to this one and the database's change policy permits migrate, apply them with \`${cliCommand(invocation, 'db migrate')}\`; \`${cliCommand(invocation, 'migration status')}\` shows whether they do.`,
    `If this contract is the one the database should be at, no migration leads to it, and the database's change policy permits reconcile, change the database to it with \`${cliCommand(invocation, 'db update')}\`.`,
    'If this contract is older than the one the database is signed with, deploy the application with the newer contract instead of changing the database.',
  ];
  return new ActionableCliError(
    'CONTRACT.SIGNATURE_MISMATCH',
    'The database is signed with a different contract',
    {
      why: `The database's contract signature records contract ${hashes.actual ?? 'none'}, and this contract is ${hashes.expected}: the database has not been brought to this contract, or this contract is older than the database's.`,
      fix: choices.join(' '),
      nextActions: choices.map(chooseAction),
      meta: hashes,
    },
  );
}

/** The signature holds the contract's storage hash and another profile hash: migrating changes nothing, signing records the contract's capabilities. */
function errorProfileHashMismatch(
  hashes: {
    readonly expected?: string;
    readonly actual?: string;
  },
  invocation: CliInvocation,
): ActionableCliError {
  return new ActionableCliError(
    'CONTRACT.SIGNATURE_MISMATCH',
    'The database is signed for other capabilities',
    {
      why: "Contract profileHash does not match the database's contract signature. The database matches the contract's storage, but it was signed for another list of capabilities.",
      nextActions: [
        {
          kind: 'run-command',
          label:
            "Sign the database, which first checks that it provides the contract's capabilities and then records the contract's profile hash in its signature",
          command: cliCommand(invocation, 'db sign'),
        },
      ],
      ...(Object.keys(hashes).length > 0 ? { meta: hashes } : {}),
    },
  );
}

function verifyOutput(inputs: {
  readonly mode: DbVerifyMode;
  readonly outcome: DbVerifyOutput['outcome'];
  readonly strict: boolean;
  readonly target: TargetOutput;
  readonly contract: { readonly storageHash: string; readonly profileHash?: string };
  readonly verified: VerifyDatabaseResult | undefined;
  readonly schema:
    | {
        readonly results: ReadonlyMap<string, VerifyDatabaseSchemaResult>;
        readonly unclaimed: readonly string[];
      }
    | undefined;
  readonly leftoverSignatures?: readonly LeftoverSignature[];
}): DbVerifyOutput {
  const { verified, schema } = inputs;
  const signature = verified?.signature;
  return {
    mode: inputs.mode,
    outcome: inputs.outcome,
    contract: {
      storageHash: inputs.contract.storageHash,
      ...ifDefined('profileHash', inputs.contract.profileHash),
    },
    target: inputs.target,
    ...ifDefined(
      'signature',
      signature === undefined
        ? undefined
        : {
            ...ifDefined('storageHash', signature.storageHash),
            ...ifDefined('profileHash', signature.profileHash),
          },
    ),
    schemaVerification: schema === undefined ? 'skipped' : 'performed',
    ...(schema === undefined
      ? {}
      : {
          strict: inputs.strict,
          spaces: [...schema.results].map(([spaceId, result]) => spaceSchemaOf(spaceId, result)),
          unclaimed: [...schema.unclaimed],
        }),
    ...ifDefined(
      'missingCodecs',
      verified?.missingCodecs === undefined ? undefined : [...verified.missingCodecs],
    ),
    ...ifDefined('codecCoverageSkipped', verified?.codecCoverageSkipped),
    ...ifDefined('leftoverSignatures', leftoverSignaturesOf(inputs.leftoverSignatures)),
  };
}

function verifyDocument(inputs: {
  readonly ok: boolean;
  readonly mode: Extract<DbVerifyMode, 'full' | 'signature-only'>;
  readonly summary: string;
  readonly verified: VerifyDatabaseResult;
  readonly schema: DbVerifyReport['schema'];
  readonly schemaVerification: 'performed' | 'skipped';
  readonly unclaimed: readonly string[] | undefined;
  readonly warning: string | undefined;
  readonly elapsed: number;
}): DbVerifyDocument {
  return {
    ok: inputs.ok,
    summary: inputs.summary,
    mode: inputs.mode,
    contract: inputs.verified.contract,
    ...ifDefined('signature', inputs.verified.signature),
    target: inputs.verified.target,
    ...ifDefined('missingCodecs', inputs.verified.missingCodecs),
    ...ifDefined('codecCoverageSkipped', inputs.verified.codecCoverageSkipped),
    ...ifDefined('schema', inputs.schema),
    ...ifDefined('unclaimed', inputs.unclaimed),
    ...ifDefined('warning', inputs.warning),
    meta: {
      ...(inputs.verified.meta ?? {}),
      schemaVerification: inputs.schemaVerification,
    },
    timings: { total: inputs.elapsed },
  };
}

function schemaSummary(combined: CombinedVerifyResult): NonNullable<DbVerifyReport['schema']> {
  return {
    summary: combined.result.summary,
    strict: combined.result.meta?.strict ?? false,
    warnings: (combined.result.schema.warnings?.issues ?? []).map(issueLabel),
  };
}

function headerBlock(inputs: {
  readonly contractPath: string;
  readonly mode: DbVerifyMode;
  readonly strict: boolean;
  readonly database: string | undefined;
}): Block {
  return {
    kind: 'fields',
    rail: true,
    rows: [
      { label: 'contract', value: inputs.contractPath },
      { label: 'mode', value: modeLabel(inputs.mode, inputs.strict) },
      ...(inputs.database === undefined ? [] : [{ label: 'database', value: inputs.database }]),
    ],
  };
}

/** Says that the database still holds signatures of spaces the project no longer has, and what removes them. */
function leftoverSignatureNote(
  signatures: readonly LeftoverSignature[],
  configuredExtensionIds: ReadonlySet<string>,
  invocation: CliInvocation,
): readonly Block[] {
  return byLeftoverExtensionKind(signatures, ({ space }) => space, configuredExtensionIds).map(
    ({ kind, items }): Block => {
      const one = items.length === 1;
      const names = items.map(({ space }) => `"${space}"`).join(', ');
      return {
        kind: 'summary',
        status: 'info',
        text: `The database still has the ${one ? 'signature of extension' : 'signatures of extensions'} ${names}, ${leftoverExtensionClause(kind, one)}. This does not fail the check. Prisma removes ${one ? 'it' : 'them'} the next time \`${cliCommand(invocation, 'db migrate')}\` applies a migration, or \`${cliCommand(invocation, 'db update')}\` or \`${cliCommand(invocation, 'db init')}\` runs. To remove ${one ? 'it' : 'them'} now, run \`${cliCommand(invocation, 'db sign')}\`.`,
      };
    },
  );
}

function verifyPresentations(inputs: {
  readonly document: DbVerifyDocument;
  readonly output: DbVerifyOutput;
  readonly header: Block;
  readonly leftoverSignatures?: readonly LeftoverSignature[];
  readonly configuredExtensionIds: ReadonlySet<string>;
  readonly invocation: CliInvocation;
}): Presentations {
  const document = inputs.document;
  const warnings = document.schema?.warnings ?? [];
  const unclaimed = document.unclaimed ?? [];
  return {
    stdout: noDataLines(
      'The exit code is the result of a verification; --json carries the findings.',
    ),
    next: () => [],
    human: (): readonly Block[] => [
      inputs.header,
      { kind: 'summary', status: document.ok ? 'ok' : 'error', text: document.summary },
      ...(document.ok
        ? [
            {
              kind: 'fields' as const,
              rows: [
                { label: 'storageHash', value: document.contract.storageHash },
                ...(document.contract.profileHash === undefined
                  ? []
                  : [{ label: 'profileHash', value: document.contract.profileHash }]),
              ],
            },
          ]
        : []),
      ...(warnings.length === 0 && unclaimed.length === 0
        ? []
        : [
            {
              kind: 'tree' as const,
              roots: [
                ...(warnings.length === 0
                  ? []
                  : [
                      {
                        label: 'Schema warnings',
                        status: 'warn' as const,
                        children: warnings.map((message) => ({
                          label: message,
                          status: 'warn' as const,
                        })),
                      },
                    ]),
                ...(unclaimed.length === 0
                  ? []
                  : [
                      {
                        label: 'Unclaimed elements (declared by no contract)',
                        status: 'warn' as const,
                        children: unclaimed.map((name) => ({
                          label: name,
                          status: 'warn' as const,
                        })),
                      },
                    ]),
              ],
            },
          ]),
      ...(document.warning === undefined
        ? []
        : [{ kind: 'summary' as const, status: 'warn' as const, text: document.warning }]),
      ...leftoverSignatureNote(
        inputs.leftoverSignatures ?? [],
        inputs.configuredExtensionIds,
        inputs.invocation,
      ),
    ],
    json: () => inputs.output,
  };
}

function schemaPresentations(inputs: {
  readonly document: SchemaVerifyDocument;
  readonly output: DbVerifyOutput;
  readonly header: Block;
  readonly strict: boolean;
  readonly leftoverSignatures?: readonly LeftoverSignature[];
  readonly configuredExtensionIds: ReadonlySet<string>;
  readonly invocation: CliInvocation;
}): Presentations {
  return {
    stdout: noDataLines(
      'The exit code is the result of a verification; --json carries the findings.',
    ),
    next: () => [],
    human: (): readonly Block[] => [
      inputs.header,
      ...schemaFindingBlocks({
        result: inputs.document,
        unclaimed: inputs.document.unclaimed,
        strict: inputs.strict,
      }),
      {
        kind: 'summary',
        status: inputs.document.ok ? 'ok' : 'error',
        text: inputs.document.summary,
      },
      ...leftoverSignatureNote(
        inputs.leftoverSignatures ?? [],
        inputs.configuredExtensionIds,
        inputs.invocation,
      ),
    ],
    json: () => inputs.output,
  };
}

/**
 * One diagnostic per contract space whose live schema does not satisfy its
 * contract, plus the combined verdict when only the unclaimed list failed it.
 */
function driftDiagnostics(inputs: {
  readonly contract: Contract;
  readonly appSpaceId: string;
  readonly perSpace: ReadonlyMap<string, CombinedVerifyResult['result']>;
  readonly combined: CombinedVerifyResult;
  readonly strict: boolean;
  readonly invocation: CliInvocation;
}): readonly Diagnostic[] {
  const failed = [...inputs.perSpace].filter(([, result]) => !result.ok);
  const refusing = spacesRefusingDatabase(
    failed.map(([space, result]) => [space, result.schema.issues] as const),
  );
  const databaseRefused = refusing.length > 0;
  const app = inputs.perSpace.get(inputs.appSpaceId)?.schema;
  const deleted = deletedByDbUpdate({
    contract: inputs.contract,
    issues: app?.issues ?? [],
    warnings: app?.warnings?.issues ?? [],
  });
  const perSpace = failed.map(([space, result]) =>
    schemaVerdictDiagnostic({
      result,
      space,
      refusingSpaces: refusing.filter((other) => other !== space),
      deletedWarnings: deleted.warnings,
      nextActions: schemaDriftNextActions({
        verb: 'verify',
        contractRef: undefined,
        issues: result.schema.issues,
        recovery: { kind: 'db-update' },
        databaseRefused,
        dbUpdateDeletes: deleted.issues.length + deleted.warnings.length > 0,
        leftByDbUpdate:
          inputs.strict &&
          result.schema.issues.length > 0 &&
          result.schema.issues.every(
            (issue) => issueOutcome(issue) === 'not-expected' && !deleted.issues.includes(issue),
          )
            ? space === inputs.appSpaceId
              ? 'control-policy'
              : 'extension'
            : undefined,
        invocation: inputs.invocation,
      }),
    }),
  );
  if (perSpace.length > 0) {
    return perSpace;
  }
  return [
    schemaVerdictDiagnostic({
      result: inputs.combined.result,
      space: undefined,
      refusingSpaces: [],
      deletedWarnings: [],
      nextActions: [
        {
          kind: 'user-choice',
          label: 'Declare the unclaimed elements in a contract, or drop them from the database',
        },
      ],
    }),
  ];
}

/**
 * Builds the command with its control-client factory injected, so tests mount
 * the same tree over a fake client instead of mocking the client module.
 */
export function createDbVerifyCommand(
  createClient: typeof createControlClient = createControlClient,
) {
  return defineOrmCommand({
    help: {
      summary:
        "Check whether the database's contract signature and live schema match your contract",
      description:
        "Verifies the database's contract signature first, then checks that the\n" +
        'database schema matches your contract. Use `--signature-only` to check\n' +
        'only the contract signature, `--schema-only` to skip it and inspect only\n' +
        'the live schema, and `--strict` to fail if the database includes elements\n' +
        'not present in the contract.\n' +
        'Exit codes: 0 = the database matches the contract, 2 = the check could\n' +
        'not run (conflicting mode flags, no emitted contract, unreachable\n' +
        'database), 4 = drift or a contract signature finding.',
      examples: [
        'db verify',
        'db verify --db $DATABASE_URL',
        'db verify --strict',
        'db verify --schema-only',
        'db verify --signature-only',
        'db verify --json',
      ],
    },
    outputSchema: outputSchemaSpecifier('db verify'),
    args: {
      flags: {
        db: dbFlag,
        signatureOnly: flag.boolean({
          brief: "Skip schema verification and only check the database's contract signature",
        }),
        schemaOnly: flag.boolean({
          brief:
            'Skip contract signature verification and only check whether the live schema satisfies the contract',
        }),
        strict: flag.boolean({
          brief: 'Treat schema elements not present in the contract as an error',
        }),
      },
    },
    needs: { config: ormConfigSection },
    exitCodes: { 4: 'verification found drift or contract signature findings' },
    handler: async (args, ctx) => {
      const strict = args.flags.strict;
      const resolved = resolveMode({
        signatureOnly: args.flags.signatureOnly,
        schemaOnly: args.flags.schemaOnly,
        strict,
      });
      if (!resolved.ok) {
        return notOk(resolved.failure);
      }
      const mode = resolved.value;
      const command = commandLine(mode, strict);

      const emitted = await readEmittedContract({
        config: ctx.config,
        cwd: ctx.cwd,
        commandName: command,
      });
      if (!emitted.ok) {
        return notOk(emitted.failure);
      }

      const connection = requireVerifyConnection({
        config: ctx.config,
        db: args.flags.db,
        commandLine: command,
      });
      if (!connection.ok) {
        return notOk(connection.failure);
      }
      const dbConnection = connection.value;

      const header = headerBlock({
        contractPath: emitted.value.displayPath,
        mode,
        strict,
        database: typeof dbConnection === 'string' ? maskConnectionUrl(dbConnection) : undefined,
      });
      const migrationsDir = migrationsDirFor(ctx.config);
      const invocation = cliInvocation(ctx, args.flags.db);
      const client = createClient({
        family: ctx.config.family,
        target: ctx.config.target,
        adapter: ctx.config.adapter,
        ...ifDefined('driver', ctx.config.driver),
        extensions: ctx.config.extensions ?? [],
      });
      const onProgress = controlProgressReporter(ctx.report);
      const target = targetOf({
        familyId: ctx.config.family.familyId,
        targetId: ctx.config.target.targetId,
      });
      const startedAt = Date.now();

      try {
        if (mode === 'schema-only') {
          await client.connect(dbConnection);
          const aggregate = await client.dbVerify({
            contract: emitted.value.contract,
            migrationsDir,
            strict,
            skipSchema: false,
            skipSignature: true,
            invocation,
            onProgress,
          });
          if (!aggregate.ok) {
            return notOk(normalizeError(aggregate.failure));
          }
          const combined = combineVerifyResults(
            aggregate.value.schemaResults,
            aggregate.value.appSpaceId,
            strict,
            aggregate.value.unclaimed,
          );
          const document: SchemaVerifyDocument = {
            ...combined.result,
            unclaimed: combined.unclaimed,
          };
          const output = verifyOutput({
            mode,
            outcome: combined.result.ok ? 'match' : 'schema-drift',
            strict,
            target,
            contract: combined.result.contract,
            verified: undefined,
            schema: { results: aggregate.value.schemaResults, unclaimed: combined.unclaimed },
          });
          return ok(
            ctx.present(
              {
                data: output,
                exitCode: combined.result.ok ? 0 : FINDINGS_EXIT_CODE,
                diagnostics: combined.result.ok
                  ? []
                  : driftDiagnostics({
                      contract: emitted.value.contract,
                      appSpaceId: aggregate.value.appSpaceId,
                      perSpace: aggregate.value.schemaResults,
                      combined,
                      strict,
                      invocation,
                    }),
              },
              schemaPresentations({
                invocation: cliInvocation(ctx, args.flags.db),
                configuredExtensionIds: configuredExtensionIdsOf(ctx.config.extensions),
                document,
                output,
                header,
                strict,
              }),
            ),
          );
        }

        // The single-contract signature check and the aggregate verifier cover
        // different failure lanes, so full mode runs both, as it does today.
        const verified = await client.verify({
          contract: emitted.value.contract,
          connection: dbConnection,
          onProgress,
        });
        if (!verified.ok) {
          // The signature verdict returns before the aggregate verifier runs, so
          // neither the live schema nor the unclaimed list was looked at — even
          // in full mode.
          const document = verifyDocument({
            ok: false,
            mode,
            summary: verified.summary,
            verified,
            schema: undefined,
            schemaVerification: 'skipped',
            unclaimed: undefined,
            warning: undefined,
            elapsed: Date.now() - startedAt,
          });
          const output = verifyOutput({
            mode,
            outcome: 'signature-mismatch',
            strict,
            target,
            contract: verified.contract,
            verified,
            schema: undefined,
          });
          return ok(
            ctx.present(
              {
                data: output,
                exitCode: FINDINGS_EXIT_CODE,
                diagnostics: [signatureFindingDiagnostic(verified, invocation)],
              },
              verifyPresentations({
                invocation: cliInvocation(ctx, args.flags.db),
                configuredExtensionIds: configuredExtensionIdsOf(ctx.config.extensions),
                document,
                output,
                header,
              }),
            ),
          );
        }

        const aggregate = await client.dbVerify({
          contract: emitted.value.contract,
          migrationsDir,
          strict,
          skipSchema: mode === 'signature-only',
          skipSignature: false,
          invocation,
          onProgress,
        });
        if (!aggregate.ok) {
          return notOk(normalizeError(aggregate.failure));
        }

        // Per-space signature drift is the verdict of a check that ran to
        // completion, so it settles at exit 4 next to the single-contract
        // signature findings — including under --signature-only, whose whole job
        // is that check.
        const drift = aggregate.value.signatureDrift;
        if (drift !== null) {
          // Full mode ran the schema check before the drift verdict, so the
          // document carries its outcome; --signature-only never ran it and
          // reports the same absence as the signature branch above.
          const driftCombined =
            mode === 'signature-only'
              ? undefined
              : combineVerifyResults(
                  aggregate.value.schemaResults,
                  aggregate.value.appSpaceId,
                  strict,
                  aggregate.value.unclaimed,
                );
          const document = verifyDocument({
            ok: false,
            mode,
            summary: normalizeError(drift).message,
            verified,
            schema: driftCombined === undefined ? undefined : schemaSummary(driftCombined),
            schemaVerification: driftCombined === undefined ? 'skipped' : 'performed',
            unclaimed: driftCombined?.unclaimed,
            warning: undefined,
            elapsed: Date.now() - startedAt,
          });
          const output = verifyOutput({
            mode,
            outcome: 'signature-mismatch',
            strict,
            target,
            contract: verified.contract,
            verified,
            schema:
              driftCombined === undefined
                ? undefined
                : { results: aggregate.value.schemaResults, unclaimed: driftCombined.unclaimed },
            leftoverSignatures: aggregate.value.leftoverSignatures,
          });
          return ok(
            ctx.present(
              {
                data: output,
                exitCode: FINDINGS_EXIT_CODE,
                diagnostics: [
                  signatureDriftDiagnostic(drift),
                  ...(driftCombined !== undefined && !driftCombined.result.ok
                    ? driftDiagnostics({
                        contract: emitted.value.contract,
                        appSpaceId: aggregate.value.appSpaceId,
                        perSpace: aggregate.value.schemaResults,
                        combined: driftCombined,
                        strict,
                        invocation,
                      })
                    : []),
                ],
              },
              verifyPresentations({
                invocation: cliInvocation(ctx, args.flags.db),
                configuredExtensionIds: configuredExtensionIdsOf(ctx.config.extensions),
                document,
                output,
                header,
                leftoverSignatures: aggregate.value.leftoverSignatures,
              }),
            ),
          );
        }

        if (mode === 'signature-only') {
          const document = verifyDocument({
            ok: true,
            mode,
            summary: "The database's contract signature matches the contract",
            verified,
            schema: undefined,
            schemaVerification: 'skipped',
            unclaimed: undefined,
            warning: 'Schema verification skipped because --signature-only was provided',
            elapsed: Date.now() - startedAt,
          });
          const output = verifyOutput({
            mode,
            outcome: 'match',
            strict,
            target,
            contract: verified.contract,
            verified,
            schema: undefined,
            leftoverSignatures: aggregate.value.leftoverSignatures,
          });
          return ok(
            ctx.present(
              { data: output, exitCode: 0 },
              verifyPresentations({
                invocation: cliInvocation(ctx, args.flags.db),
                configuredExtensionIds: configuredExtensionIdsOf(ctx.config.extensions),
                document,
                output,
                header,
                leftoverSignatures: aggregate.value.leftoverSignatures,
              }),
            ),
          );
        }

        const combined = combineVerifyResults(
          aggregate.value.schemaResults,
          aggregate.value.appSpaceId,
          strict,
          aggregate.value.unclaimed,
        );
        if (!combined.result.ok) {
          const document: SchemaVerifyDocument = {
            ...combined.result,
            unclaimed: combined.unclaimed,
          };
          const output = verifyOutput({
            mode,
            outcome: 'schema-drift',
            strict,
            target,
            contract: verified.contract,
            verified,
            schema: { results: aggregate.value.schemaResults, unclaimed: combined.unclaimed },
            leftoverSignatures: aggregate.value.leftoverSignatures,
          });
          return ok(
            ctx.present(
              {
                data: output,
                exitCode: FINDINGS_EXIT_CODE,
                diagnostics: driftDiagnostics({
                  contract: emitted.value.contract,
                  appSpaceId: aggregate.value.appSpaceId,
                  perSpace: aggregate.value.schemaResults,
                  combined,
                  strict,
                  invocation,
                }),
              },
              schemaPresentations({
                invocation: cliInvocation(ctx, args.flags.db),
                configuredExtensionIds: configuredExtensionIdsOf(ctx.config.extensions),
                document,
                output,
                header,
                strict,
                leftoverSignatures: aggregate.value.leftoverSignatures,
              }),
            ),
          );
        }

        const document = verifyDocument({
          ok: true,
          mode,
          summary: "The database's contract signature and schema match the contract",
          verified,
          schema: schemaSummary(combined),
          schemaVerification: 'performed',
          unclaimed: combined.unclaimed,
          warning: undefined,
          elapsed: Date.now() - startedAt,
        });
        const output = verifyOutput({
          mode,
          outcome: 'match',
          strict,
          target,
          contract: verified.contract,
          verified,
          schema: { results: aggregate.value.schemaResults, unclaimed: combined.unclaimed },
          leftoverSignatures: aggregate.value.leftoverSignatures,
        });
        return ok(
          ctx.present(
            { data: output, exitCode: 0 },
            verifyPresentations({
              invocation: cliInvocation(ctx, args.flags.db),
              configuredExtensionIds: configuredExtensionIdsOf(ctx.config.extensions),
              document,
              output,
              header,
              leftoverSignatures: aggregate.value.leftoverSignatures,
            }),
          ),
        );
      } catch (error) {
        return notOk(verificationThrow({ error, commandLine: command, connection: dbConnection }));
      } finally {
        await closeQuietly(client);
      }
    },
  });
}
