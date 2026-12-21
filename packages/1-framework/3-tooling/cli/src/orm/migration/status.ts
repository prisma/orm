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
} from '@internal/migration-tools/aggregate-verification';
import { isInSpaceHistory } from '@internal/migration-tools/migration-graph';
import type { ContractRef } from '@internal/migration-tools/ref-resolution';
import type { RefEntry, Refs } from '@internal/migration-tools/refs';
import { ifDefined } from '@internal/utils/defined';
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
import { hasMigrationPath } from '../../control-api/operations/graph-queries';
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
  deriveStatusEdgeAnnotations,
  statusForMigrationHash,
} from '../../control-api/operations/migration-status-overlay';
import {
  type DatabasePosition,
  databasePositionOf,
  migrationPlanArguments,
  type PlanEnd,
} from '../../control-api/operations/plan-arguments';
import {
  liveSignatureUse,
  requireDatabaseForLiveSignatureUse,
  resolveContractRef,
} from '../../control-api/operations/ref-resolution';
import { shellQuoted } from '../../control-api/statements/statement-flag';
import { CliStructuredError } from '../../utils/cli-errors';
import {
  closeQuietly,
  maskConnectionUrl,
  migrationDirResolutionFor,
  readContractEnvelope,
} from '../../utils/command-helpers';
import { ALL_CONTRACT_REF_FORMS } from '../../utils/contract-ref-forms';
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
import {
  type CliInvocation,
  cliCommand,
  cliInvocation,
  noSignatureText,
  type PrintedPlan,
  printedPlan,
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

const NO_DATABASE_STATE: DatabaseState = {
  signaturesBySpace: new Map(),
  ledgersBySpace: new Map(),
  readConfig: async () => ok({ policies: undefined }),
  close: async () => {},
};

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

/** Where a space's status path starts: the signature the database holds, or a contract `--from` names. */
export type StatusOrigin =
  | { readonly kind: 'database'; readonly signature: ContractSignatureRecordLike | undefined }
  | { readonly kind: 'offline'; readonly hash: string };

function originHashOf(origin: StatusOrigin | undefined): string {
  return origin?.kind === 'offline' ? origin.hash : contractHashAtSignature(origin?.signature);
}

function currentContractOf(origin: StatusOrigin | undefined): string | undefined {
  return origin?.kind === 'offline' ? origin.hash : origin?.signature?.storageHash;
}

function originKindOf(
  origin: StatusOrigin | undefined,
  signatureDiverged: boolean,
): StatusOriginKind {
  if (origin === undefined) return 'unknown';
  if (origin.kind === 'offline') return 'given';
  if (origin.signature === undefined) return 'unsigned';
  return signatureDiverged ? 'signature-not-in-graph' : 'signed';
}

function spaceStateOf(inputs: {
  readonly origin: StatusOrigin | undefined;
  readonly signatureDiverged: boolean;
  readonly hasNoPath: boolean;
  readonly atTarget: boolean;
}): SpaceState | undefined {
  if (inputs.origin === undefined) return undefined;
  if (inputs.signatureDiverged || inputs.hasNoPath) return 'no-path';
  return inputs.atTarget ? 'up-to-date' : 'pending';
}

function describeOrigin(origin: StatusOrigin): string {
  if (origin.kind === 'offline') {
    return `the --from contract (${shortDisplayHash(origin.hash)})`;
  }
  return origin.signature !== undefined
    ? `the database state (${shortDisplayHash(origin.signature.storageHash)})`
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
function authorText(target: { readonly plan: PrintedPlan; readonly listCommand: string }): string {
  const { plan } = target;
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
  readonly origin: StatusOrigin;
  readonly targetHash: string;
  readonly target: StatusTarget;
  /** Whether a migration of the space could not be read: the path may be in it, so no migration is advised. */
  readonly migrationsLeftOut?: boolean;
}): string {
  const signaturePart = describeOrigin(args.origin);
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
  if (args.pendingCount === 0) {
    return 'Up to date';
  }
  const to =
    args.refName === undefined ? shortDisplayHash(args.targetHash) : shellQuoted(args.refName);
  const migrate = `run \`${cliCommand(args.invocation, 'db migrate', ['--to', to])}\``;
  return args.unsigned
    ? `${args.pendingCount} pending — the database has no contract signature; if it is empty, ${migrate}`
    : `${args.pendingCount} pending — ${migrate}`;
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
  readonly from: string | undefined;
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
          ...(inputs.from === undefined ? [] : [{ label: 'from', value: inputs.from }]),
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
      'signature by default. --from names the origin instead and runs offline,\n' +
      'unless --from or --to is @db, which reads\n' +
      'the database. Use `migration graph` for topology, `migration log` for\n' +
      'history, and `migration list` for on-disk enumeration.',
    examples: [
      'migration status',
      'migration status --db $DATABASE_URL',
      'migration status --to production',
      'migration status --from abc123 --to production',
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
      from: flag.string({
        brief: `Origin contract reference (${ALL_CONTRACT_REF_FORMS}). With --from the path is computed offline, unless --from or --to is @db`,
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
    const { from, to } = args.flags;
    const { liveOrigin, liveTarget, needsDatabase } = liveSignatureUse({ from, to });
    const missingDb = requireDatabaseForLiveSignatureUse({
      from,
      to,
      dbConnection,
      hasDriver,
      commandName: 'migration status',
    });
    if (missingDb !== null) {
      return notOk(normalizeError(missingDb));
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

    for (const name of [liveTarget ? undefined : to, liveOrigin ? undefined : from]) {
      if (name === undefined) continue;
      const unreadable = unreadableRefNamed(aggregate, aggregate.app.spaceId, name);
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

    let fromOverrideHash: string | undefined;
    if (from !== undefined && !liveOrigin) {
      const resolved = resolveContractRef(from, refContext);
      if (!resolved.ok) {
        return notOk(normalizeError(resolved.failure));
      }
      fromOverrideHash = resolved.value.hash;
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

    const connects = needsDatabase && dbConnection !== undefined && hasDriver;
    let database: DatabaseState = NO_DATABASE_STATE;
    if (connects) {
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
      database = read.value;
    }
    try {
      const appSignature = database.signaturesBySpace.get(aggregate.app.spaceId);
      const activeRefHash = liveTarget ? contractHashAtSignature(appSignature) : toRef?.hash;
      const activeRefName = toRef?.provenance.kind === 'ref' ? toRef.provenance.refName : undefined;
      const activeRefEntry: RefEntry | undefined =
        activeRefName === undefined ? undefined : refs[activeRefName];
      if (
        activeRefName !== undefined &&
        activeRefEntry !== undefined &&
        activeRefEntry.invariants.length > 0 &&
        liveOrigin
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

        const origin: StatusOrigin | undefined = liveOrigin
          ? { kind: 'database', signature: database.signaturesBySpace.get(entry.space) }
          : isAppSpace && fromOverrideHash !== undefined
            ? { kind: 'offline', hash: fromOverrideHash }
            : undefined;
        const originHash = originHashOf(origin);
        /** The plan arguments for the application space; `adopts` says whether its advice may offer `db sign` to adopt a database with no signature, which reads the policies to decide. */
        const appPlanArguments = async (adopts: boolean) => {
          const position: DatabasePosition =
            origin === undefined
              ? { kind: 'unknown', reason: 'migration status read no database to find where it is' }
              : databasePositionOf(
                  origin.kind === 'offline' ? origin.hash : origin.signature?.storageHash,
                );
          const policies =
            adopts && position.kind === 'unmarked' ? await appPoliciesInForce() : undefined;
          const signRefused = policies !== undefined && !policies.change.includes('reconcile');
          return migrationPlanArguments(
            planSpace,
            position,
            statusPlanEnd(activeRefName, targetHash),
            signRefused ? undefined : cliCommand(invocation, 'db sign'),
          );
        };
        const appPlan = async () =>
          printedPlan(invocation, await appPlanArguments(graph.nodes.size === 0), [
            '--name',
            '<name>',
          ]);
        if (isAppSpace && origin?.kind === 'database') {
          adoptFirst = async () => noSignatureText(invocation, await appPlanArguments(true));
        }
        if (isAppSpace && originHash !== targetHash && graph.nodes.size === 0) {
          firstPlan = await appPlan();
        }
        const signatureRead = origin?.kind === 'database' || (isAppSpace && liveTarget);
        const readSignature =
          origin?.kind === 'database' ? origin.signature : signatureRead ? appSignature : undefined;
        const signatureDiverged =
          readSignature !== undefined &&
          !isInSpaceHistory(readSignature.storageHash, { graph, headHash: space.headRef?.hash });

        if (signatureDiverged) {
          divergedSignature ??= { space: entry.space, signatureHash: readSignature.storageHash };
          findings.push(
            signatureNotInGraphFinding({
              spaceId: entry.space,
              owner: isAppSpace
                ? { kind: 'application', emittedContractHash: space.headRef?.hash ?? contractHash }
                : { kind: 'extension' },
              signatureHash: readSignature.storageHash,
              targetHash,
              graph,
              migrationsDir,
              ledger: database.ledgersBySpace.get(entry.space),
              invocation,
              change: (await appPoliciesInForce())?.change,
              targetRefName: isAppSpace ? activeRefName : undefined,
            }),
          );
        }
        const hasNoPath =
          origin !== undefined &&
          !signatureDiverged &&
          originHash !== targetHash &&
          !hasMigrationPath(graph, originHash, targetHash);
        if (hasNoPath && noPath === undefined) {
          noPath = {
            origin,
            targetHash,
            migrationsLeftOut: unreadableFiles(aggregate).some(
              (file) => file.kind === 'packageUnloadable' && file.spaceId === entry.space,
            ),
            target: isAppSpace
              ? {
                  kind: 'app',
                  explicitTarget: to !== undefined,
                  refName: activeRefName,
                  plan: await appPlan(),
                  listCommand: cliCommand(invocation, 'migration list'),
                }
              : { kind: 'extension', spaceId: entry.space },
          };
        }

        const ledger = database.ledgersBySpace.get(entry.space) ?? [];
        const annotations = deriveStatusEdgeAnnotations({
          graph,
          targetHash,
          originHash,
          appliedMigrationHashes: liveOrigin ? appliedHashesFromLedger(ledger) : new Set<string>(),
          showAppliedOverlay: liveOrigin,
        });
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
          origin: originKindOf(origin, signatureDiverged),
          ...ifDefined(
            'state',
            spaceStateOf({
              origin,
              signatureDiverged,
              hasNoPath,
              atTarget: originHash === targetHash,
            }),
          ),
          ...ifDefined('currentContract', currentContractOf(origin)),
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
          ...(signatureRead ? { dbHash: contractHashAtSignature(readSignature) } : {}),
        });
      }

      const requiredInvariants = [...(activeRefEntry?.invariants ?? [])].sort();
      if (liveOrigin && requiredInvariants.length > 0) {
        const held = new Set(appSignature?.invariants ?? []);
        const missing = requiredInvariants.filter((id) => !held.has(id));
        if (missing.length > 0) {
          findings.push(missingInvariantsFinding({ missing, refName: activeRefName, invocation }));
          if (activeRefHash !== undefined) {
            const unreachable = refuseMissingInvariantPath({
              graph: appGraph,
              originHash: contractHashAtSignature(appSignature),
              targetHash: activeRefHash,
              missing,
              ...ifDefined('refName', activeRefName),
            });
            if (unreachable) {
              return notOk(normalizeError(unreachable));
            }
          }
        }
      }

      const declaredPolicies = connects ? activeRefEntry?.policies : undefined;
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

      const policiesShown = connects
        ? await policiesToShow(database, databaseConfigLocation)
        : undefined;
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
              connects && typeof dbConnection === 'string'
                ? maskConnectionUrl(dbConnection)
                : undefined,
            policies: policiesShown,
            ref: activeRefName,
            differences: differences ?? [],
            from: args.flags.from,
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
