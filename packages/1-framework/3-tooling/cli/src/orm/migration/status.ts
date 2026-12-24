import { ormConfigSection } from '@internal/config-loader';
import type { ContractSignatureRecord, LedgerEntryRecord } from '@internal/contract/types';
import { errorDatabasePoliciesCorrupt } from '@internal/errors/execution';
import {
  type DatabaseConfigRecord,
  type DatabasePolicies,
  type DatabasePolicyDifference,
  databasePoliciesOf,
  databasePolicyDifferences,
  databasePolicyValueText,
} from '@internal/framework-components/control';
import type { AggregateContractSpace } from '@internal/migration-tools/aggregate-loading';
import {
  type ContractSignatureRecordLike,
  contractHashAtSignature,
  lackedInvariants,
} from '@internal/migration-tools/aggregate-verification';
import type { MigrationToolsError } from '@internal/migration-tools/errors';
import { isInSpaceHistory } from '@internal/migration-tools/migration-graph';
import { type ContractRef, isLiveSignatureRef } from '@internal/migration-tools/ref-resolution';
import type { RefEntry, Refs } from '@internal/migration-tools/refs';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import type { Block, Presentations, Text } from '@prisma/cli-engine';
import { flag } from '@prisma/cli-engine';
import type { Diagnostic, Result } from '@prisma/cli-engine/protocol';
import { notOk, ok } from '@prisma/cli-engine/protocol';
import { createControlClient } from '../../control-api/client';
import { errorFromCaught } from '../../control-api/operations/caught-errors';
import {
  buildReadAggregate,
  loadContractRawSafely,
  mapIntegrityViolations,
  unreadableFiles,
  unreadableRefNamed,
} from '../../control-api/operations/contract-space-aggregate-loader';
import { declaredChangeOf } from '../../control-api/operations/database-policies';
import {
  hasMigrationPath,
  hasPassed,
  haveSeparateMigrations,
} from '../../control-api/operations/graph-queries';
import {
  refuseMissingInvariantPath,
  refuseUnknownInvariants,
} from '../../control-api/operations/invariants';
import {
  listRefsByContractHash,
  migrationSpaceListEntriesFromAggregate,
  runMigrationList,
} from '../../control-api/operations/migration-list';
import {
  appliedHashesFromLedger,
  deriveStatusOverlay,
  statusForMigrationHash,
} from '../../control-api/operations/migration-status-overlay';
import {
  databasePositionOf,
  migrationPlanArguments,
  type PlanEnd,
} from '../../control-api/operations/plan-arguments';
import {
  requireDatabaseToRead,
  resolveContractRef,
} from '../../control-api/operations/ref-resolution';
import { CliStructuredError, PLAN_ON_TOP_WHY, type PlanOnTopReason } from '../../utils/cli-errors';
import {
  closeQuietly,
  maskConnectionUrl,
  migrationDirResolutionFor,
  readContractEnvelope,
} from '../../utils/command-helpers';
import { ALL_CONTRACT_REF_FORMS } from '../../utils/contract-ref-forms';
import { errorExtensionNoInvariantPath } from '../../utils/extension-path-failure';
import { renderMigrationGraphLegend } from '../../utils/formatters/migration-graph-labels';
import { TONE_MIGRATION_GRAPH_PALETTE } from '../../utils/formatters/migration-graph-palette';
import {
  indentMigrationGraphTreeBlock,
  type RenderMigrationGraphSpaceTreeInput,
  renderMigrationGraphSpaceTrees,
} from '../../utils/formatters/migration-graph-space-render';
import { createToneMigrationListStyler } from '../../utils/formatters/migration-list-styler';
import type { MigrationListEntry } from '../../utils/formatters/migration-list-types';
import { toneDrawing } from '../../utils/formatters/tone-markup';
import type { GlyphMode } from '../../utils/glyph-mode';
import type { ViolationNotAboutAFolder } from '../../utils/integrity-violation-to-check-failure';
import { DATABASE_REF } from '../../utils/next-actions';
import {
  type CliInvocation,
  cliCommand,
  cliInvocation,
  dbMigrateTo,
  noSignatureText,
  type PrintedPlan,
  printedPlan,
  quotedInvariants,
  quotedPlan,
  refSetToNewMigration,
  rerunFlags,
} from '../../utils/printed-command';
import { defineOrmCommand } from '../define-command';
import { dbFlag } from '../flags';
import { normalizeError } from '../normalize-error';
import {
  type MigrationStatusOutput,
  plannedMigrationOf,
  type SpaceState,
  type StatusOriginKind,
} from '../output/migration';
import { outputSchemaSpecifier } from '../output/schema-files';
import { databasePoliciesOutputOf } from '../output/shapes';
import { contractPathFor, displayPath, migrationsDirFor } from './paths';
import {
  contractUnreadableFinding,
  missingInvariantsFinding,
  policiesUnreadableFinding,
  type StatusFinding,
  signatureMissingFinding,
  signatureNotInGraphFinding,
} from './status-findings';
import { unreadableFileDiagnostics } from './unreadable-files';

const SHORT_HASH_LENGTH = 12;

function shortDisplayHash(hash: string): string {
  return hash.slice(0, SHORT_HASH_LENGTH);
}

interface DatabaseState {
  readonly signaturesBySpace: ReadonlyMap<string, ContractSignatureRecord>;
  readonly ledgersBySpace: ReadonlyMap<string, readonly LedgerEntryRecord[]>;
  /**
   * Reads the database's config once, or why a role may not read it. Status shows the policies it holds, and warns that they cannot be read only when a finding or its advice needs them, so a role that may not read the config runs plain status with no warning.
   */
  readonly readConfig: () => Promise<Result<DatabaseConfigRecord, CliStructuredError>>;
  /** Closes the connection the config is read on. */
  readonly close: () => Promise<void>;
}

/** The database's config; a role that may not read it is reported, not refused. */
async function readDatabaseConfig(
  client: ControlClient,
  connection: string | undefined,
): Promise<Result<DatabaseConfigRecord, CliStructuredError>> {
  try {
    return ok(await client.readDatabaseConfig());
  } catch (error) {
    const reported = errorFromCaught(
      error,
      (message) => `Failed to read the database's config: ${message}`,
      { connection },
    );
    if (reported.code === 'CONTRACT.DATABASE_POLICIES_READ_FAILED') {
      return notOk(reported);
    }
    throw reported;
  }
}

/** The policies in force, or why they cannot be read: the role may not read them, or they are not valid. */
function databasePoliciesRead(
  config: Result<DatabaseConfigRecord, CliStructuredError>,
  databaseConfigLocation: string,
): Result<DatabasePolicies, CliStructuredError> {
  if (!config.ok) return notOk(config.failure);
  const read = databasePoliciesOf(config.value);
  return read.ok
    ? ok(read.value)
    : notOk(errorDatabasePoliciesCorrupt({ why: read.failure.why, databaseConfigLocation }));
}

/** The database's policies as `migration status` shows them: read, not valid, or not read because the read failed. */
type PoliciesShown =
  | { readonly kind: 'read'; readonly policies: DatabasePolicies }
  | { readonly kind: 'corrupt'; readonly error: CliStructuredError }
  | { readonly kind: 'unreadable'; readonly code: string; readonly databaseConfigLocation: string };

/** Reads the policies to show them. A failed read, refused or not, is shown and never fails the command; policies that are not valid are a fault in the database, which status warns of; a fault in Prisma's own code still fails it. */
async function policiesToShow(
  database: DatabaseState,
  databaseConfigLocation: string,
): Promise<PoliciesShown> {
  let config: Result<DatabaseConfigRecord, CliStructuredError>;
  try {
    config = await database.readConfig();
  } catch (error) {
    if (!CliStructuredError.is(error)) throw error;
    return { kind: 'unreadable', code: error.code, databaseConfigLocation };
  }
  if (!config.ok) {
    return { kind: 'unreadable', code: config.failure.code, databaseConfigLocation };
  }
  const read = databasePoliciesRead(config, databaseConfigLocation);
  return read.ok
    ? { kind: 'read', policies: read.value }
    : { kind: 'corrupt', error: read.failure };
}

type ControlClient = ReturnType<typeof createControlClient>;

/** Whatever the configured driver takes: a connection string for some drivers, a settings record for others. */
type ConnectionInput = Parameters<ControlClient['connect']>[0];

async function readDatabaseState(inputs: {
  readonly client: ControlClient;
  readonly connection: ConnectionInput;
  readonly spaceIds: readonly string[];
}): Promise<Result<DatabaseState, ReturnType<typeof normalizeError>>> {
  const { client } = inputs;
  try {
    await client.connect(inputs.connection);
    const signaturesBySpace = new Map(await client.readAllSignatures());
    const ledgersBySpace = new Map<string, readonly LedgerEntryRecord[]>();
    for (const spaceId of inputs.spaceIds) {
      ledgersBySpace.set(spaceId, await client.readLedger(spaceId));
    }
    const connection = typeof inputs.connection === 'string' ? inputs.connection : undefined;
    let config: Promise<Result<DatabaseConfigRecord, CliStructuredError>> | undefined;
    return ok({
      signaturesBySpace,
      ledgersBySpace,
      readConfig: () => {
        config ??= readDatabaseConfig(client, connection);
        return config;
      },
      close: () => closeQuietly(client),
    });
  } catch (error) {
    await closeQuietly(client);
    return notOk(
      normalizeError(
        errorFromCaught(error, (message) => `Failed to read database state: ${message}`, {
          connection: typeof inputs.connection === 'string' ? inputs.connection : undefined,
        }),
      ),
    );
  }
}

function originKindOf(
  signature: ContractSignatureRecordLike | undefined,
  signatureDiverged: boolean,
): StatusOriginKind {
  if (signature === undefined) return 'unsigned';
  return signatureDiverged ? 'signature-not-in-graph' : 'signed';
}

function spaceStateOf(inputs: {
  readonly signatureDiverged: boolean;
  readonly hasNoPath: boolean;
  readonly atTarget: boolean;
  readonly pendingCount: number;
}): SpaceState {
  if (inputs.signatureDiverged || inputs.hasNoPath) return 'no-path';
  return inputs.atTarget && inputs.pendingCount === 0 ? 'up-to-date' : 'pending';
}

function describeDatabaseState(signature: ContractSignatureRecordLike | undefined): string {
  return signature !== undefined
    ? `the database state (${shortDisplayHash(signature.storageHash)})`
    : 'the database state';
}

/**
 * What a status path aims at: the app space's target, which `--to` may name, with the
 * `migration plan` that authors the missing path, or an extension space's head.
 */
export type StatusTarget =
  | {
      readonly kind: 'app';
      readonly explicitTarget: boolean;
      readonly refName: string | undefined;
      readonly plan: PrintedPlan;
      readonly listCommand: string;
      /** Present when a plan straight to the target would drop what the database has, for `reason`: `plan` then goes to the emitted contract, which `emitCommand` writes. `mayBePlanned` says that migrations on disk already continue from the database's contract, so that plan may be one of them. */
      readonly planOnTop?: {
        readonly reason: PlanOnTopReason;
        readonly emitCommand: string;
        readonly mayBePlanned: boolean;
        /** Points the ref `--to` named at the new migration; absent without a ref, and for the `db` ref. */
        readonly refSetCommand?: string;
      };
    }
  | { readonly kind: 'extension'; readonly spaceId: string };

/** Where `migration status` aims, as `migration plan` would end there: a ref, or a contract by its hash. */
function statusPlanEnd(refName: string | undefined, targetHash: string): PlanEnd {
  return refName === undefined
    ? { kind: 'contract', hash: targetHash }
    : { kind: 'ref', name: refName };
}

/** The summary with no migrations: the `migration plan` that writes the first, or why none can. */
function firstPlanText(plan: PrintedPlan | undefined): string {
  if (plan === undefined) return 'No migrations found';
  switch (plan.kind) {
    case 'runs':
      return `No migrations found. Run \`${plan.command}\` to author the first.`;
    case 'fill':
      return `No migrations found. Run \`${plan.command}\` to author the first. ${plan.fill}.`;
    case 'none':
      return `No migrations found, and no migration plan can author the first. ${plan.reason}.`;
  }
}

/** How the summary says to author the missing path, or why no `migration plan` can. */
function authorText(target: Extract<StatusTarget, { readonly kind: 'app' }>): string {
  const { plan, planOnTop } = target;
  if (planOnTop !== undefined && plan.kind !== 'none') {
    const ref = planOnTop.refSetCommand === undefined ? undefined : target.refName;
    const state =
      planOnTop.reason === 'separate'
        ? 'The database and the target each have migrations the other lacks.'
        : ref === undefined
          ? PLAN_ON_TOP_WHY.passed
          : 'The database has already passed the target.';
    const put =
      ref === undefined
        ? 'Put'
        : `If \`${ref}\` does not deploy to this database, change nothing, and check \`--db\`. If it does: put`;
    const changes =
      planOnTop.reason === 'separate' ? "both sides' changes" : 'what you want to deploy';
    const noChanges =
      planOnTop.reason === 'passed' && ref !== undefined
        ? ' (if the plan finds no changes, go on to the ref)'
        : planOnTop.mayBePlanned
          ? ' (if the plan finds no changes, the migration is already on disk, so use the newest one)'
          : '';
    return `${state} ${put} ${changes} in the contract source, run \`${planOnTop.emitCommand}\`, then plan again with ${quotedPlan(plan)}${noChanges}${planOnTop.refSetCommand === undefined ? '' : `, and point the ref at it${planOnTop.reason === 'passed' ? ', or at a later migration that is already on disk,' : ''} with \`${planOnTop.refSetCommand}\``}`;
  }
  switch (plan.kind) {
    case 'runs':
      return `Run \`${plan.command}\` to author one`;
    case 'fill':
      return `Run \`${plan.command}\` to author one. ${plan.fill}`;
    case 'none':
      return `No migration plan can author one. ${plan.reason}. Inspect the graph with \`${target.listCommand}\``;
  }
}

export function buildNoPathSummary(args: {
  /** The signature the database holds for the space, where the status starts. */
  readonly signature: ContractSignatureRecordLike | undefined;
  readonly targetHash: string;
  readonly target: StatusTarget;
  /** Whether a migration of the space could not be read: the path may be in it, so no migration is advised. */
  readonly migrationsLeftOut?: boolean;
}): string {
  const signaturePart = describeDatabaseState(args.signature);
  const targetShort = shortDisplayHash(args.targetHash);
  const { target } = args;
  if (args.migrationsLeftOut === true) {
    return `No migration path from ${signaturePart} to ${shortDisplayHash(args.targetHash)} among the migrations that could be read. A migration that could not be read may hold the path, so repair it first, as its warning says.`;
  }
  if (target.kind === 'extension') {
    return `No migration path from ${signaturePart} to the head of extension space \`${target.spaceId}\` (${targetShort}).`;
  }
  if (!target.explicitTarget) {
    return `No migration path from ${signaturePart} to the application's contract (${targetShort}). ${authorText(target)}.`;
  }
  const targetLabel =
    target.refName !== undefined
      ? `the target (${targetShort} via \`${target.refName}\`)`
      : `the target (${targetShort})`;
  return `No migration path from ${signaturePart} to ${targetLabel}. ${authorText(target)}, or pass \`--to <contract>\` to pick a reachable target.`;
}

export function buildStatusHeadline(args: {
  readonly pendingCount: number;
  /** The invariants the ref requires that the database does not record, which the pending migrations provide. */
  readonly requiredInvariants?: readonly string[];
  readonly targetHash: string;
  /** The ref `--to` named, which the suggested run names too, so it checks the ref's policies. */
  readonly refName?: string | undefined;
  readonly signatureDiverged: boolean;
  readonly signatureHash: string | undefined;
  /** The database has no signature, so `db migrate` would apply every migration from the first and fits only an empty database. */
  readonly unsigned: boolean;
  /** The command line whose `--config` and `--db` the suggested run repeats. */
  readonly invocation: CliInvocation | undefined;
}): string {
  if (args.signatureDiverged && args.signatureHash !== undefined) {
    return `The database's contract signature ${shortDisplayHash(args.signatureHash)} is not in the on-disk migration graph`;
  }
  const command =
    args.refName === undefined
      ? cliCommand(args.invocation, 'db migrate', ['--to', shortDisplayHash(args.targetHash)])
      : dbMigrateTo(args.invocation, args.refName);
  const migrate = `run \`${command}\``;
  if (args.pendingCount === 0) {
    return 'Up to date';
  }
  const required = args.requiredInvariants ?? [];
  const pending =
    required.length > 0
      ? `${args.pendingCount} pending, providing data changes ${quotedInvariants(required)}`
      : `${args.pendingCount} pending`;
  return args.unsigned
    ? `${pending} — the database has no contract signature; if it is empty, ${migrate}`
    : `${pending} — ${migrate}`;
}

interface SpaceSection {
  readonly space: string;
  readonly tree: string;
  readonly showHeading: boolean;
}

/**
 * One space's section: its heading, where more than one space is in scope, on
 * top of its tree. Heading and tree are one drawing so the heading stays a
 * bare label — a `summary` would put a status glyph in front of it.
 */
function sectionBlock(section: SpaceSection): Block {
  const heading: readonly Text[] = section.showHeading
    ? [[{ text: `${section.space}:`, tone: 'heading' }]]
    : [];
  const body: readonly Text[] =
    section.tree.length === 0
      ? [[{ text: '(no migrations)', tone: 'muted' }]]
      : toneDrawing(section.tree);
  return { kind: 'drawing', lines: [...heading, ...body] };
}

const policyValueJson = (value: DatabasePolicyDifference['declared']) =>
  typeof value === 'string' ? value : [...value];

function policyDifferenceJson({ setting, declared, inForce }: DatabasePolicyDifference) {
  return { setting, declared: policyValueJson(declared), inForce: policyValueJson(inForce) };
}

/** Each policy setting the ref declares that differs from the one the database records. */
function differencesBlock(differences: readonly DatabasePolicyDifference[]): Block {
  return {
    kind: 'drawing',
    lines: [
      [{ text: 'differences:', tone: 'heading' }],
      ...differences.map(
        ({ setting, declared, inForce }): Text => [
          {
            text: `  ${setting}: ref declares ${databasePolicyValueText(declared)}, database has ${databasePolicyValueText(inForce)}`,
          },
        ],
      ),
    ],
  };
}

function policiesRows(
  policies: PoliciesShown | undefined,
): readonly { readonly label: string; readonly value: string }[] {
  if (policies === undefined || policies.kind === 'corrupt') return [];
  if (policies.kind === 'unreadable') {
    return [
      { label: 'policies', value: `could not be read from ${policies.databaseConfigLocation}` },
    ];
  }
  const { change, dataProtection } = policies.policies;
  return [
    { label: 'change policy', value: change.join(', ') },
    {
      label: 'data protection',
      value: `${dataProtection.dataLoss}, ${dataProtection.accessWidening}`,
    },
  ];
}

function statusPresentations(inputs: {
  readonly document: MigrationStatusOutput;
  readonly sections: readonly SpaceSection[];
  readonly headline: Block;
  readonly migrationsDir: string;
  readonly database: string | undefined;
  /** The database's policies as status shows them; undefined when no database was read. */
  readonly policies: PoliciesShown | undefined;
  readonly ref: string | undefined;
  readonly differences: readonly DatabasePolicyDifference[];
  readonly space: string | undefined;
  readonly legend: string | undefined;
}): Presentations {
  const legend = inputs.legend;
  return {
    stdout: () =>
      inputs.document.spaces.flatMap((space) =>
        space.migrations.map((migration) => [
          space.spaceId,
          migration.dirName,
          migration.from,
          migration.to,
          migration.operationCount,
          migration.status,
        ]),
      ),
    next: () => [],
    human: (): readonly Block[] => [
      {
        kind: 'fields',
        rail: true,
        rows: [
          { label: 'migrations', value: inputs.migrationsDir },
          ...(inputs.database === undefined ? [] : [{ label: 'database', value: inputs.database }]),
          ...policiesRows(inputs.policies),
          ...(inputs.ref === undefined ? [] : [{ label: 'ref', value: inputs.ref }]),
          ...(inputs.space === undefined ? [] : [{ label: 'space', value: inputs.space }]),
        ],
      },
      ...(legend === undefined ? [] : [{ kind: 'drawing' as const, lines: toneDrawing(legend) }]),
      ...inputs.sections.map(sectionBlock),
      ...(inputs.differences.length === 0 ? [] : [differencesBlock(inputs.differences)]),
      inputs.headline,
    ],
    json: () => inputs.document,
  };
}

export const migrationStatusCommand = defineOrmCommand({
  help: {
    summary: 'Show migration path and pending status',
    description:
      'Shows which migrations are pending between the contract the database is\n' +
      "signed with and the target contract. Reads the database's contract\n" +
      'signature, so it needs a database. Use `migration graph` for topology,\n' +
      '`migration log` for history, and `migration list` for on-disk enumeration.',
    examples: [
      'migration status',
      'migration status --db $DATABASE_URL',
      'migration status --to production',
      'migration status --ascii',
      'migration status --legend',
    ],
  },
  outputSchema: outputSchemaSpecifier('migration status'),
  args: {
    flags: {
      db: dbFlag,
      space: flag.string({ brief: 'Narrow output to a single contract space', placeholder: 'id' }),
      to: flag.string({
        brief: `Target contract reference (${ALL_CONTRACT_REF_FORMS})`,
        placeholder: 'contract',
      }),
      legend: flag.boolean({ brief: 'Print a key for the tree glyphs and lane colors' }),
      ascii: flag.boolean({ brief: 'Use ASCII glyphs (pipe-friendly)' }),
    },
  },
  needs: { config: ormConfigSection },
  handler: async (args, ctx) => {
    const migrationsDir = migrationsDirFor(ctx.config);
    const dbConnection = args.flags.db ?? ctx.config.db?.connection;
    const hasDriver = ctx.config.driver !== undefined;
    const { to } = args.flags;
    const liveTarget = isLiveSignatureRef(to);
    const missingDb = requireDatabaseToRead({
      to,
      dbConnection,
      hasDriver,
      commandName: 'migration status',
      why: `migration status reports where the database stands, so it reads the database's contract signature. For the migration graph alone, run \`${cliCommand(cliInvocation(ctx, args.flags.db), 'migration graph')}\`.`,
    });
    if (missingDb !== null) {
      return notOk(normalizeError(missingDb));
    }
    if (dbConnection === undefined) {
      throw new InvariantError('A database is required only once a connection is configured');
    }

    const findings: StatusFinding[] = [];

    const loaded = await buildReadAggregate(ctx.config, {
      migrationsDir,
      whenFileUnreadable: 'report',
    });
    if (!loaded.ok) {
      return notOk(normalizeError(loaded.failure));
    }
    const { aggregate, contractHash, databaseConfigLocation, contractRefusal } = loaded.value;
    const invocation = cliInvocation(ctx, args.flags.db);
    const refs: Refs = aggregate.app.refs;
    findings.push(...unreadableFileDiagnostics(aggregate, migrationsDir, ctx.cwd));

    const contractConfig = {
      contract: ifDefined('output', contractPathFor(ctx.config)),
    };
    try {
      await readContractEnvelope(contractConfig);
      if (contractRefusal !== undefined) {
        findings.push(contractUnreadableFinding(contractRefusal, invocation));
      }
    } catch (error) {
      findings.push(
        contractUnreadableFinding(
          contractRefusal ?? (error instanceof Error ? error.message : 'unknown error'),
          invocation,
        ),
      );
    }

    if ((await loadContractRawSafely(contractConfig)) !== null) {
      const corruption = mapIntegrityViolations(
        aggregate
          .checkIntegrity()
          .filter(
            (violation): violation is ViolationNotAboutAFolder =>
              violation.kind === 'hashMismatch' || violation.kind === 'providedInvariantsMismatch',
          ),
        migrationsDir,
      );
      if (corruption) {
        return notOk(normalizeError(corruption));
      }
    }

    const appGraph = aggregate.app.graph();
    const refContext = {
      graph: appGraph,
      refs,
      contractHash,
      migrationDirResolution: migrationDirResolutionFor(ctx.config, ctx.cwd),
    };

    if (to !== undefined && !liveTarget) {
      const unreadable = unreadableRefNamed(aggregate, aggregate.app.spaceId, to);
      if (unreadable !== undefined) {
        const refusal = mapIntegrityViolations([unreadable], migrationsDir);
        if (refusal !== null) return notOk(normalizeError(refusal));
      }
    }

    let toRef: ContractRef | undefined;
    if (to !== undefined && !liveTarget) {
      const resolved = resolveContractRef(to, refContext);
      if (!resolved.ok) {
        return notOk(normalizeError(resolved.failure));
      }
      toRef = resolved.value;
    }

    const listSpaces = await migrationSpaceListEntriesFromAggregate(aggregate, migrationsDir);
    const listed = runMigrationList({
      spaces: listSpaces,
      ...ifDefined('spaceFilter', args.flags.space),
    });
    if (!listed.ok) {
      return notOk(normalizeError(listed.failure));
    }
    const scopedSpaces = listed.value.spaces;

    const read = await readDatabaseState({
      client: createControlClient({
        family: ctx.config.family,
        target: ctx.config.target,
        adapter: ctx.config.adapter,
        ...ifDefined('driver', ctx.config.driver),
        extensions: ctx.config.extensions ?? [],
      }),
      connection: dbConnection,
      spaceIds: scopedSpaces.map((entry) => entry.space),
    });
    if (!read.ok) {
      return notOk(read.failure);
    }
    const database = read.value;
    try {
      const appSignature = database.signaturesBySpace.get(aggregate.app.spaceId);
      const activeRefHash = liveTarget ? contractHashAtSignature(appSignature) : toRef?.hash;
      const activeRefName = toRef?.provenance.kind === 'ref' ? toRef.provenance.refName : undefined;
      const activeRefEntry: RefEntry | undefined =
        activeRefName === undefined ? undefined : refs[activeRefName];
      if (
        activeRefName !== undefined &&
        activeRefEntry !== undefined &&
        activeRefEntry.invariants.length > 0
      ) {
        const unknown = refuseUnknownInvariants({
          graph: appGraph,
          signatureInvariants: appSignature?.invariants ?? [],
          refInvariants: activeRefEntry.invariants,
          refName: activeRefName,
        });
        if (unknown) {
          return notOk(normalizeError(unknown));
        }
      }

      const glyphMode: GlyphMode = args.flags.ascii ? 'ascii' : 'unicode';
      const styler = createToneMigrationListStyler();
      const showSpaceHeadings = scopedSpaces.length > 1;

      const statusSpaces: MigrationStatusOutput['spaces'][number][] = [];
      const renderInputs: Array<RenderMigrationGraphSpaceTreeInput & { readonly spaceId: string }> =
        [];
      const emptySpaces: string[] = [];
      let divergedSignature: { readonly space: string; readonly signatureHash: string } | undefined;
      let noPath: Parameters<typeof buildNoPathSummary>[0] | undefined;
      let firstPlan: PrintedPlan | undefined;
      let adoptFirst: (() => Promise<string | undefined>) | undefined;
      let appHasMigrationsLeft = false;
      let headlineTargetHash = activeRefHash ?? contractHash;
      let totalPending = 0;
      /** The first extension space no route of whose migrations provides what its head requires; reported after the application space's refusal, in the order `db migrate` plans the spaces. */
      let extensionFailure: MigrationToolsError | undefined;
      let appDataRunsAgain = false;

      let reportedUnreadablePolicies = false;
      /** The database's policies, read when first needed, or undefined when they cannot be read, which is reported once as a finding. */
      const appPoliciesInForce = async (): Promise<DatabasePolicies | undefined> => {
        const policiesRead = databasePoliciesRead(
          await database.readConfig(),
          databaseConfigLocation,
        );
        if (policiesRead.ok) return policiesRead.value;
        if (!reportedUnreadablePolicies) {
          reportedUnreadablePolicies = true;
          findings.push(policiesUnreadableFinding(policiesRead.failure));
        }
        return undefined;
      };
      const appDeclaredChange = async () => {
        const config = await database.readConfig();
        return declaredChangeOf(config.ok ? config.value : { policies: undefined }, activeRefEntry);
      };
      const held = new Set(appSignature?.invariants ?? []);
      const appInScope = scopedSpaces.some((entry) => entry.space === aggregate.app.spaceId);
      const requiredInvariants = appInScope
        ? [...(activeRefEntry?.invariants ?? [])].sort().filter((id) => !held.has(id))
        : [];
      for (const entry of scopedSpaces) {
        const space: AggregateContractSpace | undefined = aggregate.space(entry.space);
        if (space === undefined) {
          continue;
        }
        const graph = space.graph();
        const planSpace = { graph, refs: space.refs, emittedHash: contractHash };
        const spaceContractHash = space.contract().storage.storageHash;
        const isAppSpace = entry.space === aggregate.app.spaceId;
        const targetHash = isAppSpace ? (activeRefHash ?? spaceContractHash) : spaceContractHash;
        if (isAppSpace) {
          headlineTargetHash = targetHash;
        }

        const signature = database.signaturesBySpace.get(entry.space);
        const originHash = contractHashAtSignature(signature);
        const planOnTopReason: PlanOnTopReason | undefined = !isAppSpace
          ? undefined
          : haveSeparateMigrations(graph, originHash, targetHash)
            ? 'separate'
            : activeRefName !== undefined && hasPassed(graph, originHash, targetHash)
              ? 'passed'
              : undefined;
        /** The plan arguments for the application space; `adopts` says whether its advice may offer `db sign` to adopt a database with no signature, which reads the policies to decide. */
        const appPlanArguments = async (adopts: boolean) => {
          const position = databasePositionOf(signature?.storageHash);
          const policies =
            adopts && position.kind === 'unmarked' ? await appPoliciesInForce() : undefined;
          const signRefused = policies !== undefined && !policies.change.includes('reconcile');
          return migrationPlanArguments(
            planSpace,
            position,
            planOnTopReason !== undefined
              ? { kind: 'emitted' }
              : statusPlanEnd(activeRefName, targetHash),
            signRefused ? undefined : cliCommand(invocation, 'db sign'),
          );
        };
        const appPlan = async () =>
          printedPlan(invocation, await appPlanArguments(graph.nodes.size === 0), [
            '--name',
            '<name>',
          ]);
        if (isAppSpace) {
          adoptFirst = async () => noSignatureText(invocation, await appPlanArguments(true));
        }
        if (isAppSpace && originHash !== targetHash && graph.nodes.size === 0) {
          firstPlan = await appPlan();
        }
        const unreadableMigrations = unreadableFiles(aggregate).flatMap((file) =>
          file.kind === 'packageUnloadable' && file.spaceId === entry.space ? [file.dirName] : [],
        );
        const signatureDiverged =
          signature !== undefined &&
          !isInSpaceHistory(signature.storageHash, { graph, headHash: space.headRef?.hash });

        if (signatureDiverged) {
          divergedSignature ??= { space: entry.space, signatureHash: signature.storageHash };
          findings.push(
            signatureNotInGraphFinding({
              spaceId: entry.space,
              owner: isAppSpace
                ? { kind: 'application', emittedContractHash: space.headRef?.hash ?? contractHash }
                : { kind: 'extension' },
              signatureHash: signature.storageHash,
              targetHash,
              graph,
              migrationsDir,
              ledger: database.ledgersBySpace.get(entry.space),
              invocation,
              change: (await appPoliciesInForce())?.change,
              declaredChange: await appDeclaredChange(),
              targetRefName: isAppSpace ? activeRefName : undefined,
              unreadableMigrations,
            }),
          );
        }
        const hasNoPath =
          !signatureDiverged &&
          originHash !== targetHash &&
          !hasMigrationPath(graph, originHash, targetHash);
        if (hasNoPath && noPath === undefined) {
          noPath = {
            signature,
            targetHash,
            migrationsLeftOut: unreadableMigrations.length > 0,
            target: isAppSpace
              ? {
                  kind: 'app',
                  explicitTarget: to !== undefined,
                  refName: activeRefName,
                  plan: await appPlan(),
                  listCommand: cliCommand(invocation, 'migration list'),
                  ...(planOnTopReason !== undefined
                    ? {
                        planOnTop: {
                          reason: planOnTopReason,
                          emitCommand: cliCommand(invocation, 'contract emit'),
                          mayBePlanned:
                            (await appPlanArguments(false)).startsAfterUnapplied === true,
                          ...(activeRefName === undefined || activeRefName === DATABASE_REF
                            ? {}
                            : { refSetCommand: refSetToNewMigration(invocation, activeRefName) }),
                        },
                      }
                    : {}),
                }
              : { kind: 'extension', spaceId: entry.space },
          };
        }

        const ledger = database.ledgersBySpace.get(entry.space) ?? [];
        const targetInvariants =
          isAppSpace && activeRefEntry !== undefined
            ? activeRefEntry.invariants
            : (space.headRef?.invariants ?? []);
        const required = lackedInvariants(targetInvariants, signature);
        const { annotations, unsatisfied } = deriveStatusOverlay({
          graph,
          targetHash,
          originHash,
          appliedMigrationHashes: appliedHashesFromLedger(ledger),
          requiredInvariants: new Set(required),
        });
        if (isAppSpace) {
          appDataRunsAgain = [...annotations].some(
            ([hash, annotation]) =>
              annotation.runsAgain === true &&
              (graph.migrationByHash.get(hash)?.invariants ?? []).some((id) =>
                requiredInvariants.includes(id),
              ),
          );
        }
        if (unsatisfied !== undefined && !isAppSpace) {
          extensionFailure ??= errorExtensionNoInvariantPath({
            spaceId: entry.space,
            fromHash: originHash,
            targetHash,
            required,
            unsatisfied,
            command: 'db migrate',
            invocation: {
              ...invocation,
              rerunArgs: rerunFlags({
                to,
                advanceRef: undefined,
                noAdvanceRef: undefined,
                permitPolicyChange: undefined,
              }),
            },
          });
        }
        const migrations = entry.migrations.map((migration: MigrationListEntry) => ({
          ...plannedMigrationOf(migration),
          refs: [...migration.refs],
          ...ifDefined('status', statusForMigrationHash(migration.hash, annotations) ?? undefined),
        }));
        const pending = migrations.filter((migration) => migration.status === 'pending').length;
        totalPending += pending;
        if (isAppSpace) {
          appHasMigrationsLeft = pending > 0 || originHash !== targetHash;
        }

        statusSpaces.push({
          spaceId: entry.space,
          origin: originKindOf(signature, signatureDiverged),
          state: spaceStateOf({
            signatureDiverged,
            hasNoPath,
            atTarget: originHash === targetHash,
            pendingCount: pending,
          }),
          ...ifDefined('currentContract', signature?.storageHash),
          targetContract: targetHash,
          migrations,
        });

        if (graph.nodes.size === 0) {
          emptySpaces.push(entry.space);
          continue;
        }
        renderInputs.push({
          spaceId: entry.space,
          graph,
          migrations: entry.migrations,
          liveContractHash: contractHash,
          refsByHash: listRefsByContractHash(space),
          statusOverlayByHash: annotations,
          colorize: true,
          glyphMode,
          styler,
          palette: TONE_MIGRATION_GRAPH_PALETTE,
          isAppSpace,
          dbHash: originHash,
        });
      }

      if (requiredInvariants.length > 0) {
        findings.push(
          missingInvariantsFinding({
            required: requiredInvariants,
            refName: activeRefName,
            runsAgain: appDataRunsAgain,
            invocation,
          }),
        );
        if (activeRefHash !== undefined) {
          const unreachable = refuseMissingInvariantPath({
            spaceId: aggregate.app.spaceId,
            graph: appGraph,
            originHash: contractHashAtSignature(appSignature),
            targetHash: activeRefHash,
            required: requiredInvariants,
            ...ifDefined('refName', activeRefName),
            emittedHash: contractHash,
            apply: dbMigrateTo(invocation, activeRefName),
            invocation,
          });
          if (unreachable) {
            return notOk(normalizeError(unreachable));
          }
        }
      }
      if (extensionFailure !== undefined) {
        return notOk(normalizeError(extensionFailure));
      }

      const declaredPolicies = activeRefEntry?.policies;
      const policiesToCompare =
        declaredPolicies === undefined ? undefined : await appPoliciesInForce();
      const differences: readonly DatabasePolicyDifference[] | undefined =
        declaredPolicies === undefined || policiesToCompare === undefined
          ? undefined
          : databasePolicyDifferences(declaredPolicies, policiesToCompare);

      const rendered = renderMigrationGraphSpaceTrees(renderInputs);
      const treesBySpace = new Map(
        renderInputs.map((input, index) => [input.spaceId, rendered[index] ?? '']),
      );
      const sections: readonly SpaceSection[] = scopedSpaces.map((entry) => {
        const tree = treesBySpace.get(entry.space) ?? '';
        return {
          space: entry.space,
          tree:
            showSpaceHeadings && tree.length > 0 ? indentMigrationGraphTreeBlock(tree, '  ') : tree,
          showHeading: showSpaceHeadings,
        };
      });

      const adoptFirstText = appHasMigrationsLeft ? await adoptFirst?.() : undefined;
      if (adoptFirstText !== undefined) {
        findings.push(signatureMissingFinding(adoptFirstText));
      }

      const everySpaceEmpty = scopedSpaces.every((entry) => entry.migrations.length === 0);
      const pathSummary = everySpaceEmpty
        ? firstPlanText(firstPlan)
        : noPath !== undefined
          ? buildNoPathSummary(noPath)
          : buildStatusHeadline({
              pendingCount: totalPending,
              requiredInvariants,
              targetHash: headlineTargetHash,
              refName: activeRefName,
              signatureDiverged: divergedSignature !== undefined,
              signatureHash: divergedSignature?.signatureHash,
              unsigned: adoptFirstText !== undefined,
              invocation,
            });

      const summary =
        differences !== undefined && differences.length > 0 && activeRefName !== undefined
          ? `${pathSummary}; policies differ from ${activeRefName}`
          : pathSummary;

      const policiesShown = await policiesToShow(database, databaseConfigLocation);
      if (policiesShown?.kind === 'corrupt' && !reportedUnreadablePolicies) {
        reportedUnreadablePolicies = true;
        findings.push(policiesUnreadableFinding(policiesShown.error));
      }

      const diagnostics: readonly Diagnostic[] = findings;
      const document: MigrationStatusOutput = {
        spaces: statusSpaces,
        ...ifDefined(
          'policies',
          policiesShown?.kind === 'read'
            ? databasePoliciesOutputOf(policiesShown.policies)
            : undefined,
        ),
        ...ifDefined(
          'policiesUnreadable',
          policiesShown?.kind === 'unreadable'
            ? {
                code: policiesShown.code,
                databaseConfigLocation: policiesShown.databaseConfigLocation,
              }
            : undefined,
        ),
        ...ifDefined('policyDifferences', differences?.map(policyDifferenceJson)),
      };
      const alarming =
        divergedSignature !== undefined ||
        totalPending > 0 ||
        noPath !== undefined ||
        (differences !== undefined && differences.length > 0);

      return ok(
        ctx.present(
          { data: document, diagnostics },
          statusPresentations({
            document,
            sections,
            headline: { kind: 'summary', status: alarming ? 'warn' : 'ok', text: summary },
            migrationsDir: displayPath(migrationsDir, ctx.cwd),
            database:
              typeof dbConnection === 'string' ? maskConnectionUrl(dbConnection) : undefined,
            policies: policiesShown,
            ref: activeRefName,
            differences: differences ?? [],
            space: args.flags.space,
            legend: args.flags.legend
              ? renderMigrationGraphLegend({
                  colorize: true,
                  glyphMode,
                  styler,
                  palette: TONE_MIGRATION_GRAPH_PALETTE,
                })
              : undefined,
          }),
        ),
      );
    } finally {
      await database.close();
    }
  },
});
