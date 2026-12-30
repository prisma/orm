import type { LedgerEntryRecord } from '@internal/contract/types';
import type { ChangeStrategy } from '@internal/framework-components/control';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import type { MigrationEdge, MigrationGraph } from '@internal/migration-tools/graph';
import { isGraphNode } from '@internal/migration-tools/migration-graph';
import { ifDefined } from '@internal/utils/defined';
import { APP_UPGRADE_GUIDES_URL } from '@internal/utils/upgrade-guides';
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
  | { readonly kind: 'extension' };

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
  /** The database's change policy in force, which decides the recoveries the advice may give; undefined when the policies cannot be read, and the advice then recommends no command. */
  readonly change: readonly ChangeStrategy[] | undefined;
  /** The ref the command was given as the application space's target, which the advice names in place of its hash. */
  readonly targetRefName: string | undefined;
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

const MOVE_WITHOUT_RESET =
  'db update moves the database without a reset, and asks before losing data unless the database permits it.';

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

const POLICIES_UNREADABLE: Advice = {
  fix: "The database's change policy cannot be read, so the way back onto the graph cannot be chosen: have whoever owns the database make its policies readable first.",
  nextActions: [],
};

function applicationAdvice(
  found: ContractSignatureOutsideGraph,
  owner: SpaceOwner & { readonly kind: 'application' },
  history: LedgerAfterGraph | undefined,
  change: readonly ChangeStrategy[],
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
  if (!change.includes('reconcile')) {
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
    fix: [
      `${MOVE_WITHOUT_RESET} Preview the changes, then reconcile it:`,
      `  ${dryRun}`,
      `  ${reconcile}`,
    ].join('\n'),
    nextActions: [
      runCommandAction(`${MOVE_WITHOUT_RESET} Preview the changes`, dryRun),
      runCommandAction('Reconcile the database', reconcile),
    ],
  };
}

/** The migrations a ledger records, and those among them that end at another hash than their migration on disk. */
interface EarlierRelease {
  readonly applied: readonly string[];
  readonly changed: readonly string[];
  /** The migration of the ledger's last row, which ended at the hash the signature names. */
  readonly last: string;
}

/** What the ledger shows of the space whose signature is outside its graph. */
type SignatureHistory = Pick<
  ContractSignatureOutsideGraph,
  'signatureHash' | 'graph' | 'ledger'
> & {
  readonly owner: Pick<SpaceOwner, 'kind'>;
};

/**
 * Whether the ledger shows that an earlier release, which gave some of the same contracts other hashes, applied every migration it records: each is still on disk under its directory name, each ends either at the hash of its migration on disk or at a hash outside the graph, the signature is where the ledger ends, and the on-disk migrations follow one another from the empty contract, so none was inserted before one the database applied. A ledger that starts again at the empty contract, as after a reset, still follows. A release can change only some hashes, as one that renames a namespace only some contracts have.
 */
function migratedByEarlierRelease({
  signatureHash,
  graph,
  ledger,
}: SignatureHistory): EarlierRelease | undefined {
  if (ledger === undefined || ledger.at(-1)?.to !== signatureHash) return undefined;
  const onDisk = new Map([...graph.migrationByHash.values()].map((edge) => [edge.dirName, edge]));
  const edges: MigrationEdge[] = [];
  const changed = new Set<string>();
  for (const applied of ledger) {
    const edge = onDisk.get(applied.migrationName);
    if (edge === undefined) return undefined;
    if (applied.to !== edge.to) {
      if (isGraphNode(applied.to, graph)) return undefined;
      changed.add(applied.migrationName);
    }
    const previousTo = edges.at(-1)?.to ?? EMPTY_CONTRACT_HASH;
    if (edge.from !== previousTo && edge.from !== EMPTY_CONTRACT_HASH) return undefined;
    edges.push(edge);
  }
  return {
    applied: [...new Set(ledger.map((applied) => applied.migrationName))],
    changed: [...changed],
    last: ledger.at(-1)?.migrationName ?? '',
  };
}

/**
 * With one migration at another hash, an application migration planned again after it was applied gives the same ledger. An extension's migrations come with the extension, so its user cannot plan one again.
 */
function ledgerTellsHashesApart(owner: Pick<SpaceOwner, 'kind'>, earlier: EarlierRelease): boolean {
  return owner.kind === 'extension' || earlier.changed.length >= 2;
}

function andList(names: readonly string[]): string {
  const shown = names.slice(0, NAMES_IN_WHY);
  const hidden = names.length - shown.length;
  if (hidden > 0) return `${shown.join(', ')} and ${hidden} more`;
  return shown.length < 2 ? shown.join('') : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`;
}

function earlierReleaseCause(owner: Pick<SpaceOwner, 'kind'>, earlier: EarlierRelease): string {
  const { applied, changed } = earlier;
  if (changed.length < applied.length) {
    const one = changed.length === 1;
    return `Every migration its ledger records is still on disk under the same name, but for ${andList(changed)} the ledger records the ${one ? 'hash' : 'hashes'} an earlier release gave ${one ? 'that contract, and its contract signature names it' : `those contracts, and its contract signature names the one ${earlier.last} ended at`}.`;
  }
  const [only, ...others] = applied;
  if (only === undefined || others.length > 0) {
    return 'Every migration its ledger records is still on disk under the same name, but its contract signature and ledger record the hashes an earlier release gave those contracts.';
  }
  const onDisk = `The one migration its ledger records, ${only}, is still on disk under the same name,`;
  return ledgerTellsHashesApart(owner, earlier)
    ? `${onDisk} but its contract signature and ledger record the hash an earlier release gave that contract.`
    : `${onDisk} but with another hash: either an earlier release, which gave its contract another hash, applied it, or it has since been planned again with different content.`;
}

/** The earlier release the ledger shows, when it does: a ledger where only some migrations are at another hash counts only when it tells that apart from migrations planned again. */
function earlierReleaseOf(found: SignatureHistory): EarlierRelease | undefined {
  const earlier = migratedByEarlierRelease(found);
  if (earlier === undefined) return undefined;
  const partly = earlier.changed.length < earlier.applied.length;
  return partly && !ledgerTellsHashesApart(found.owner, earlier) ? undefined : earlier;
}

/** An upgrade that changes the hashes of contracts a database already records, newest first, with where its instructions say how to sign each database. */
const UPGRADES_THAT_CHANGE_HASHES = [
  { from: '8.0.0-rc.28', to: '8.0.0-rc.29', where: 'under "Deploy and sign every database"' },
  {
    from: '8.0.0-rc.25',
    to: '8.0.0-rc.26',
    where: 'in `contract-hash-inputs`, under "Sign every database in that release\'s deploy"',
  },
] as const;

/**
 * The ledger does not show which release gave the database its hashes, so the advice names each upgrade that changes them, by the releases a database was last deployed with. The upgrade instructions say whether each database needs signing and at which contract. The error prints no `db sign`: the ledger cannot show every history in which signing skips a migration, and a migrations-only policy would need `--force`, which no advice suggests.
 */
function signAsTheUpgradeGuideSaysAdvice(): Advice {
  const signs = UPGRADES_THAT_CHANGE_HASHES.map((upgrade, index) => {
    const older = UPGRADES_THAT_CHANGE_HASHES[index + 1];
    const deployed =
      older === undefined
        ? `before ${upgrade.to}`
        : `with a release from ${older.to} to ${upgrade.from}`;
    return `If the database was last deployed ${deployed}, sign it as the upgrade instructions from ${upgrade.from} to ${upgrade.to} say, ${upgrade.where}. ${APP_UPGRADE_GUIDES_URL}/upgrades/${upgrade.from}-to-${upgrade.to}`;
  });
  return {
    fix: [
      'The upgrade instructions of the release that changed these hashes say whether the database needs signing, at which contract, and with which command.',
      ...signs,
    ].join('\n'),
    nextActions: signs.map((sign) => chooseAction(sign)),
  };
}

/** The cause and the advice `db migrate` and `migration status` both give for a database an earlier release migrated. */
export interface SignedByEarlierRelease {
  readonly cause: string;
  readonly fix: string;
  readonly nextActions: readonly NextAction[];
}

/** The cause and the advice when the ledger shows that an earlier release gave the space's contracts other hashes, and tells that apart from migrations planned again. */
export function signedByEarlierRelease(
  history: SignatureHistory,
): SignedByEarlierRelease | undefined {
  const earlier = earlierReleaseOf(history);
  if (earlier === undefined || !ledgerTellsHashesApart(history.owner, earlier)) return undefined;
  return {
    cause: earlierReleaseCause(history.owner, earlier),
    ...signAsTheUpgradeGuideSaysAdvice(),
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
  const signed = signedByEarlierRelease(found);
  const earlier = earlierReleaseOf(found);
  const cause =
    signed !== undefined
      ? signed.cause
      : earlier !== undefined
        ? earlierReleaseCause(owner, earlier)
        : owner.kind === 'extension'
          ? extensionCause(spaceId)
          : history === undefined
            ? CAUSE_UNKNOWN
            : historySentence(history);
  const why = `The database's contract signature names ${signatureHash}, which no migration in ${directory} starts or ends at. ${cause}`;
  const advice =
    signed !== undefined
      ? signed
      : owner.kind === 'extension'
        ? extensionAdvice(found)
        : found.change === undefined
          ? POLICIES_UNREADABLE
          : applicationAdvice(found, owner, history, found.change);
  return new ActionableCliError(
    'MIGRATION.SIGNATURE_NOT_IN_GRAPH',
    'The database is at a contract that is not in the migration graph',
    {
      why,
      fix: advice.fix,
      nextActions: [...advice.nextActions],
      meta: {
        spaceId,
        signature: { storageHash: signatureHash },
        targetHash,
        ...ifDefined('change', found.change),
        ...ifDefined('lastGraphHash', history?.lastGraphHash),
        ...(found.ledger === undefined
          ? {}
          : { missingMigrations: [...(history?.missingMigrations ?? [])] }),
      },
    },
  );
}
