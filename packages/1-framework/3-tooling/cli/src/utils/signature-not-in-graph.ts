import type { LedgerEntryRecord } from '@internal/contract/types';
import type { ChangeStrategy } from '@internal/framework-components/control';
import type { MigrationEdge, MigrationGraph } from '@internal/migration-tools/graph';
import { isGraphNode } from '@internal/migration-tools/migration-graph';
import { ifDefined } from '@internal/utils/defined';
import type { NextAction } from '@prisma/cli-engine/protocol';
import { join } from 'pathe';
import { ActionableCliError } from './cli-errors';
import { chooseAction, runCommandAction } from './next-actions';
import { type CliInvocation, cliCommand, printedPath } from './printed-command';

/** Who ships a space's migrations: the project, or an extension package. */
export type SpaceOwner =
  | {
      readonly kind: 'application';
      /** The emitted contract, which `db update` reconciles to when it is given no `--to`. */
      readonly emittedContractHash: string;
    }
  | {
      readonly kind: 'extension';
      /** Where the application space is, which `db sign` signs along with the extension. */
      readonly app: {
        readonly signatureHash: string | undefined;
        readonly emittedContractHash: string;
        readonly targetHash: string;
      };
    };

/** A space whose signature names a contract that is not a node of the space's migration graph. */
export interface ContractSignatureOutsideGraph {
  readonly spaceId: string;
  readonly owner: SpaceOwner;
  readonly signatureHash: string;
  readonly targetHash: string;
  readonly graph: MigrationGraph;
  readonly migrationsDir: string;
  /** The space's ledger in apply order, or undefined when it could not be read. */
  readonly ledger: readonly LedgerEntryRecord[] | undefined;
  readonly invocation: CliInvocation;
  /** The database's change policy in force, which decides the recoveries the advice may give. */
  readonly change: readonly ChangeStrategy[];
  /** The ref the command was given as the application space's target, which the advice names in place of its hash. */
  readonly targetRefName: string | undefined;
  /** Whether every extension space but this one is at its head, by its signature or by {@link atHeadByEarlierHashRules}: `db sign` signs each extension space at its head, so the advice signs only then. */
  readonly everyOtherExtensionAtHead: boolean;
}

/** The ledger as `read` gives it, or undefined when the read fails: the error it explains must not fail with it. */
export async function readLedgerQuietly(
  read: () => Promise<readonly LedgerEntryRecord[]>,
): Promise<readonly LedgerEntryRecord[] | undefined> {
  try {
    return await read();
  } catch {
    return undefined;
  }
}

/** What the ledger recorded after the last contract of the graph the database reached. */
interface LedgerAfterGraph {
  readonly lastGraphHash: string;
  /** Migrations applied after it whose directory is not on disk, oldest first. */
  readonly missingMigrations: readonly string[];
  /** Migrations applied after it whose directory is on disk with different content, oldest first. */
  readonly replannedMigrations: readonly string[];
  /** Whether `db update` or `db init` moved the database after it; their rows name no migration. */
  readonly movedWithoutMigration: boolean;
}

function ledgerAfterGraph(
  ledger: readonly LedgerEntryRecord[],
  graph: MigrationGraph,
): LedgerAfterGraph | undefined {
  const lastOnGraph = ledger.findLastIndex((applied) => isGraphNode(applied.to, graph));
  const last = ledger[lastOnGraph];
  if (last === undefined) {
    return undefined;
  }
  const after = ledger.slice(lastOnGraph + 1);
  const named = after.flatMap((applied) =>
    applied.migrationName === '' ? [] : [applied.migrationName],
  );
  const onDisk = new Set([...graph.migrationByHash.values()].map((edge) => edge.dirName));
  return {
    lastGraphHash: last.to,
    missingMigrations: named.filter((name) => !onDisk.has(name)),
    replannedMigrations: named.filter((name) => onDisk.has(name)),
    movedWithoutMigration: after.some((applied) => applied.migrationName === ''),
  };
}

const NAMES_IN_WHY = 5;

function nameList(names: readonly string[]): string {
  const shown = names.slice(0, NAMES_IN_WHY).join(', ');
  const hidden = names.length - NAMES_IN_WHY;
  return hidden > 0 ? `${shown}, and ${hidden} more` : shown;
}

const MOVED_BY_DB_UPDATE = '`db update` or `db init` moved it outside the migration graph.';

function whichIs(names: readonly string[], singular: string, plural: string): string {
  return `${nameList(names)}, which ${names.length === 1 ? singular : plural}`;
}

function historySentence(history: LedgerAfterGraph): string {
  const { lastGraphHash, missingMigrations, replannedMigrations, movedWithoutMigration } = history;
  const migrations = [
    ...(missingMigrations.length === 0
      ? []
      : [whichIs(missingMigrations, 'is no longer on disk', 'are no longer on disk')]),
    ...(replannedMigrations.length === 0
      ? []
      : [
          whichIs(
            replannedMigrations,
            'has since been planned again with different content',
            'have since been planned again with different content',
          ),
        ]),
  ];
  const opening = `After ${lastGraphHash}, the last graph contract it reached,`;
  if (migrations.length === 0) {
    return movedWithoutMigration
      ? `${opening} ${MOVED_BY_DB_UPDATE}`
      : `${opening} its contract signature was moved without a migration, for example by \`db sign\`.`;
  }
  const applied = `${opening} it applied ${migrations.join(', and ')}.`;
  return movedWithoutMigration ? `${applied} After that, ${MOVED_BY_DB_UPDATE}` : applied;
}

const CAUSE_UNKNOWN =
  'A migration it applied was planned again or deleted, or `db update` moved it to a contract no migration ends at.';

function extensionCause(spaceId: string): string {
  return `The migrations of extension space "${spaceId}" come with the extension; it was changed to a version whose migrations do not include that contract.`;
}

interface Advice {
  readonly fix: string;
  readonly nextActions: readonly NextAction[];
}

const MOVE_WITH_DB_UPDATE = 'Move it with db update; its data stays:';

/** The `db update` arguments that name the target as the command was given it, or undefined when `db update` cannot reach it. */
function reconcileArgs(
  found: ContractSignatureOutsideGraph,
  owner: SpaceOwner & { readonly kind: 'application' },
) {
  const reachable =
    found.graph.reverseChain.has(found.targetHash) ||
    found.targetHash === owner.emittedContractHash;
  if (!reachable) return undefined;
  if (found.targetRefName !== undefined) return ['--to', found.targetRefName];
  return found.graph.reverseChain.has(found.targetHash) ? ['--to', found.targetHash] : [];
}

function applicationAdvice(
  found: ContractSignatureOutsideGraph,
  owner: SpaceOwner & { readonly kind: 'application' },
  history: LedgerAfterGraph | undefined,
): Advice {
  const from =
    history?.lastGraphHash ??
    (found.graph.nodes.size === 0
      ? 'the empty contract'
      : 'the nearest contract in the migration graph');
  if (found.signatureHash === found.targetHash) {
    const authorOne = `The database is already at the target, but no migration ends there: author a migration from ${from} to ${found.targetHash}, commit it, and deploy again.`;
    return { fix: authorOne, nextActions: [chooseAction(authorOne)] };
  }
  if (!found.change.includes('reconcile')) {
    const migrationsOnly = `This database's change policy permits only migrations. Author migrations that bring it back onto the graph: one from ${from} to its current contract, then one from there to ${found.targetHash}. Commit them and deploy again.`;
    return { fix: migrationsOnly, nextActions: [chooseAction(migrationsOnly)] };
  }
  const toTarget = reconcileArgs(found, owner);
  if (toTarget === undefined) {
    const migrationsOnly = `Plan a migration from ${from} to the database's current contract, then one to ${found.targetHash}, commit them, and deploy again.`;
    return { fix: migrationsOnly, nextActions: [chooseAction(migrationsOnly)] };
  }
  const dryRun = cliCommand(found.invocation, 'db update', [...toTarget, '--dry-run']);
  const reconcile = cliCommand(found.invocation, 'db update', toTarget);
  return {
    fix: [MOVE_WITH_DB_UPDATE, `  ${dryRun}`, `  ${reconcile}`].join('\n'),
    nextActions: [
      runCommandAction('Preview the changes', dryRun),
      runCommandAction('Reconcile the database', reconcile),
    ],
  };
}

interface SpaceLedger {
  readonly signatureHash: string;
  readonly graph: MigrationGraph;
  readonly ledger: readonly LedgerEntryRecord[] | undefined;
}

/**
 * The last migration the database applied, when its ledger shows a release that computed contract hashes by other rules applied every migration it records: each is still on disk under its directory name, none ends at the hash the ledger recorded for it, and the signature is where the ledger ends. Undefined when the ledger cannot place the database.
 */
function appliedWithEarlierHashRules({
  signatureHash,
  graph,
  ledger,
}: SpaceLedger): MigrationEdge | undefined {
  if (ledger === undefined || ledger.at(-1)?.to !== signatureHash) return undefined;
  const onDisk = new Map([...graph.migrationByHash.values()].map((edge) => [edge.dirName, edge]));
  const edges = ledger.map((applied) => onDisk.get(applied.migrationName));
  const placed = ledger.every(
    (applied, index) => edges[index] !== undefined && !isGraphNode(applied.to, graph),
  );
  return placed ? edges.at(-1) : undefined;
}

function appliedMigrationNames(ledger: readonly LedgerEntryRecord[]): readonly string[] {
  return [...new Set(ledger.map((applied) => applied.migrationName))];
}

/**
 * With one applied migration, an application migration planned again after it was applied gives the same ledger, and `db sign`, which lets extra schema pass, could record a contract the database does not match. An extension's migrations come with the extension, so its user cannot plan one again.
 */
function ledgerTellsHashRulesApart(
  owner: SpaceOwner,
  ledger: readonly LedgerEntryRecord[],
): boolean {
  return owner.kind === 'extension' || appliedMigrationNames(ledger).length >= 2;
}

/** Whether an extension space's ledger puts it at `headHash` under the earlier hash rules. */
export function atHeadByEarlierHashRules(
  space: SpaceLedger & { readonly headHash: string },
): boolean {
  return appliedWithEarlierHashRules(space)?.to === space.headHash;
}

function earlierHashRulesCause(owner: SpaceOwner, ledger: readonly LedgerEntryRecord[]): string {
  const [only, ...others] = appliedMigrationNames(ledger);
  if (only === undefined || others.length > 0) {
    return 'Every migration its ledger records is still on disk under the same name, but with another hash: an earlier release, which computed contract hashes by other rules, applied them, and the signature names the hash that release computed.';
  }
  const onDisk = `The one migration its ledger records, ${only}, is still on disk under the same name, but with another hash:`;
  return ledgerTellsHashRulesApart(owner, ledger)
    ? `${onDisk} an earlier release, which computed contract hashes by other rules, applied it, and the signature names the hash that release computed.`
    : `${onDisk} either an earlier release, which computed contract hashes by other rules, applied it, or it has since been planned again with different content.`;
}

/** The application space's target as the command was given it, and its emitted contract. */
function appTarget(found: ContractSignatureOutsideGraph) {
  return found.owner.kind === 'application'
    ? { targetHash: found.targetHash, emittedContractHash: found.owner.emittedContractHash }
    : found.owner.app;
}

function migrateAgainArgs(found: ContractSignatureOutsideGraph): readonly string[] {
  if (found.targetRefName !== undefined) return ['--to', found.targetRefName];
  const app = appTarget(found);
  return app.targetHash !== app.emittedContractHash ? ['--to', app.targetHash] : [];
}

/**
 * The contract argument `db sign` needs to sign every space where its ledger puts it, or undefined when it cannot: `db sign` signs the application space at its argument, the emitted contract by default, and each extension space at its head.
 */
function signArgs(
  found: ContractSignatureOutsideGraph,
  lastApplied: MigrationEdge,
): readonly string[] | undefined {
  if (found.owner.kind === 'application') {
    return lastApplied.to === found.owner.emittedContractHash ? [] : [lastApplied.dirName];
  }
  const { app } = found.owner;
  if (lastApplied.to !== found.targetHash || app.signatureHash === undefined) return undefined;
  return app.signatureHash === app.emittedContractHash ? [] : [app.signatureHash];
}

/** Signs the database with this release's hashes, then runs `db migrate` again. */
function signWithThisReleaseAdvice(
  found: ContractSignatureOutsideGraph,
  contractArgs: readonly string[],
): Advice {
  const forced = !found.change.includes('reconcile');
  const sign = cliCommand(found.invocation, 'db sign', [
    ...contractArgs,
    '--no-advance-ref',
    ...(forced ? ['--force'] : []),
  ]);
  const migrate = cliCommand(found.invocation, 'db migrate', migrateAgainArgs(found));
  const record =
    "Record this release's hashes for the contract the database is at. `db sign` checks the schema has everything that contract needs and changes nothing in it";
  const intro = forced
    ? `${record}. This database's change policy permits only migrations, so \`db sign\` needs --force, which keeps the policy:`
    : `${record}:`;
  return {
    fix: [intro, `  ${sign}`, 'Then apply what is pending:', `  ${migrate}`].join('\n'),
    nextActions: [
      runCommandAction("Sign the database with this release's hashes", sign),
      runCommandAction('Apply what is pending', migrate),
    ],
  };
}

function extensionAdvice(found: ContractSignatureOutsideGraph): Advice {
  const install = `Install a version of the extension whose migrations include the contract the database is at (${found.signatureHash}), or ask the extension's maintainers for one.`;
  const list = cliCommand(found.invocation, 'migration list', ['--space', found.spaceId]);
  return {
    fix: [install, `List the space's migrations with \`${list}\`.`].join('\n'),
    nextActions: [
      chooseAction(install),
      runCommandAction(`List the migrations of extension space "${found.spaceId}"`, list),
    ],
  };
}

/**
 * `MIGRATION.SIGNATURE_NOT_IN_GRAPH`: the database's signature names a contract no migration of the space
 * starts or ends at. It explains the cause from the ledger and gives the ways back onto the graph,
 * none of which resets the database.
 */
export function errorSignatureOutsideGraph(
  found: ContractSignatureOutsideGraph,
): ActionableCliError {
  const { spaceId, signatureHash, targetHash, invocation, owner } = found;
  const history =
    found.ledger === undefined ? undefined : ledgerAfterGraph(found.ledger, found.graph);
  const directory = printedPath(invocation, join(found.migrationsDir, spaceId));
  const lastApplied = appliedWithEarlierHashRules(found);
  const contractArgs = lastApplied === undefined ? undefined : signArgs(found, lastApplied);
  const signingArgs =
    contractArgs !== undefined &&
    found.ledger !== undefined &&
    ledgerTellsHashRulesApart(owner, found.ledger) &&
    found.everyOtherExtensionAtHead
      ? contractArgs
      : undefined;
  const cause =
    contractArgs !== undefined && found.ledger !== undefined
      ? earlierHashRulesCause(owner, found.ledger)
      : owner.kind === 'extension'
        ? extensionCause(spaceId)
        : history === undefined
          ? CAUSE_UNKNOWN
          : historySentence(history);
  const why = `The database's contract signature names ${signatureHash}, which no migration in ${directory} starts or ends at. ${cause}`;
  const advice =
    signingArgs !== undefined
      ? signWithThisReleaseAdvice(found, signingArgs)
      : owner.kind === 'extension'
        ? extensionAdvice(found)
        : applicationAdvice(found, owner, history);
  return new ActionableCliError(
    'MIGRATION.SIGNATURE_NOT_IN_GRAPH',
    'The database is at a contract that is not in the migration graph',
    {
      why,
      fix: advice.fix,
      nextActions: [...advice.nextActions],
      meta: {
        spaceId,
        signatureHash,
        targetHash,
        change: found.change,
        ...ifDefined('lastGraphHash', history?.lastGraphHash),
        ...(found.ledger === undefined
          ? {}
          : { missingMigrations: [...(history?.missingMigrations ?? [])] }),
      },
    },
  );
}
