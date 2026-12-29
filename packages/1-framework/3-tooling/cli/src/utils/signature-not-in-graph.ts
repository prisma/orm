import type { LedgerEntryRecord } from '@internal/contract/types';
import type { ChangeStrategy } from '@internal/framework-components/control';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import type { MigrationEdge, MigrationGraph } from '@internal/migration-tools/graph';
import { isGraphNode } from '@internal/migration-tools/migration-graph';
import { ifDefined } from '@internal/utils/defined';
import { APP_UPGRADE_GUIDES_URL } from '@internal/utils/upgrade-guides';
import type { NextAction } from '@prisma/cli-engine/protocol';
import { join } from 'pathe';
import { shellQuoted } from '../control-api/statements/statement-flag';
import { ActionableCliError } from './cli-errors';
import { actionsAsText, chooseAction, DATABASE_REF, runCommandAction } from './next-actions';
import {
  type CliInvocation,
  cliCommand,
  dbMigrateToEmitted,
  MOVE_THE_DEPLOYED_REF,
  printedPath,
  refSetToNewMigration,
} from './printed-command';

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
  /** The database's change policy in force, which decides the recoveries the advice may give, with `declaredChange`; undefined when the policies cannot be read, and the advice then recommends no command that changes the database. */
  readonly change: readonly ChangeStrategy[] | undefined;
  /** The change policy somebody declared for the database: the one it records when that names one way, else the one the command's ref declares. Undefined when neither does, and the ledger then decides whether the advice offers `db update`. */
  readonly declaredChange: readonly ChangeStrategy[] | undefined;
  /** The ref the command was given as the application space's target, which the advice names in place of its hash. */
  readonly targetRefName: string | undefined;
  /** The migrations of the space whose files are on disk but could not be read, so the graph lacks them. */
  readonly unreadableMigrations?: readonly string[];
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

/** What the ledger recorded after the last contract of the graph the database reached, or since its start when it reached none. */
interface LedgerAfterGraph {
  readonly lastGraphHash: string | undefined;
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
  unreadableMigrations: readonly string[],
): LedgerAfterGraph {
  const lastOnGraph = ledger.findLastIndex((applied) => isGraphNode(applied.to, graph));
  const after = ledger.slice(lastOnGraph + 1);
  const named = inLastOrder(
    after.flatMap((applied) => (applied.migrationName === '' ? [] : [applied.migrationName])),
  );
  const onDisk = new Set([...graph.migrationByHash.values()].map((edge) => edge.dirName));
  return {
    lastGraphHash: ledger[lastOnGraph]?.to,
    missingMigrations: named.filter(
      (name) => !onDisk.has(name) && !unreadableMigrations.includes(name),
    ),
    replannedMigrations: named.filter((name) => onDisk.has(name)),
    movedWithoutMigration: after.some((applied) => applied.migrationName === ''),
  };
}

/** Each name once, where it occurs last. */
function inLastOrder(names: readonly string[]): readonly string[] {
  return names.filter((name, index) => names.lastIndexOf(name) === index);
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

const REPLANNED = [
  'has since been planned again with different content',
  'have since been planned again with different content',
] as const;

const CAUSE_UNKNOWN =
  'Another branch that is not merged here may have been deployed, a migration it applied may have been planned again or deleted, or `db update` may have moved it to a contract no migration ends at.';

function historySentence(history: LedgerAfterGraph): string {
  const { lastGraphHash, replannedMigrations, movedWithoutMigration } = history;
  if (lastGraphHash === undefined) return CAUSE_UNKNOWN;
  const opening = `After ${lastGraphHash}, the last graph contract it reached,`;
  if (replannedMigrations.length === 0) {
    return movedWithoutMigration
      ? `${opening} ${MOVED_BY_DB_UPDATE}`
      : `${opening} its contract signature was moved without a migration, for example by \`db sign\`.`;
  }
  const applied = `${opening} it applied ${whichIs(replannedMigrations, ...REPLANNED)}.`;
  return movedWithoutMigration ? `${applied} After that, ${MOVED_BY_DB_UPDATE}` : applied;
}

/** The migrations the application's database applied that this checkout lacks, as its ledger names them. */
interface MissingMigrations {
  readonly names: readonly string[];
  readonly newest: string;
  /** Whether the database is still where the newest one left it. */
  readonly endsAtNewest: boolean;
}

function missingMigrationsOf(
  { owner, ledger, signatureHash }: ContractSignatureOutsideGraph,
  history: LedgerAfterGraph | undefined,
): MissingMigrations | undefined {
  const names = history?.missingMigrations ?? [];
  const newest = names.at(-1);
  if (owner.kind !== 'application' || newest === undefined) return undefined;
  const last = ledger?.at(-1);
  return {
    names,
    newest,
    endsAtNewest: last?.migrationName === newest && last.to === signatureHash,
  };
}

function missingMigrationsWhy(
  found: ContractSignatureOutsideGraph,
  missing: MissingMigrations,
  history: LedgerAfterGraph | undefined,
  directory: string,
): string {
  const { lastGraphHash, replannedMigrations = [], movedWithoutMigration } = history ?? {};
  return [
    `The database applied ${whichIs(missing.names, 'is not in this checkout', 'are not in this checkout')}.`,
    `${missing.names.length === 1 ? 'It is' : 'They are'} usually from another branch that was deployed and is not merged here.`,
    `Its contract signature names ${found.signatureHash}, which no migration in ${directory} starts or ends at.`,
    ...(lastGraphHash === undefined
      ? []
      : [`The last contract it reached that is in the migration graph here is ${lastGraphHash}.`]),
    ...(replannedMigrations.length === 0
      ? []
      : [
          `It also applied ${whichIs(replannedMigrations, 'is on disk here but ends at another contract hash', 'are on disk here but end at other contract hashes')}.`,
        ]),
    ...(movedWithoutMigration
      ? ['`db update` or `db init` also moved it outside the migration graph.']
      : []),
    ...(found.ledger?.at(-1)?.to === found.signatureHash
      ? []
      : ['Its contract signature was then moved without a migration, for example by `db sign`.']),
  ].join(' ');
}

function extensionCause(spaceId: string): string {
  return `The migrations of extension space "${spaceId}" come with the extension; it was changed to a version whose migrations do not include that contract.`;
}

interface Advice {
  readonly fix: string;
  readonly nextActions: readonly NextAction[];
}

const MOVE_WITHOUT_RESET =
  "db update moves the database without a reset, and asks before losing data unless the database permits it. It drops what the target contract does not have, which may be another branch's work.";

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

function findTheBranch(found: ContractSignatureOutsideGraph, { names, newest }: MissingMigrations) {
  const directory = printedPath(found.invocation, join(found.migrationsDir, found.spaceId, newest));
  return runCommandAction(
    `Find the branch that has ${names.length === 1 ? 'it' : newest} (if git finds nothing, ask whoever deployed it)`,
    `git log --all --source --oneline -- ${shellQuoted(directory)}`,
  );
}

/**
 * Merging the branch, then planning the user's change again on top. These name every step up to the
 * deploy, because no later refusal prints them all: the merge can leave the ref at the user's own
 * migration, at the other branch's contract or at the contract before both. The plan starts at the
 * missing migration, which is right wherever the ref is.
 */
function mergeThenPlanAgain(
  found: ContractSignatureOutsideGraph,
  owner: SpaceOwner & { readonly kind: 'application' },
  { names, newest, endsAtNewest }: MissingMigrations,
): readonly NextAction[] {
  const { invocation, targetRefName } = found;
  const merge = `Merge that branch up to the last commit that was deployed, or \`main\` once it is merged there. Later commits may be unfinished, and your deploy would release them: ask the branch's owner.${endsAtNewest ? ` The commit that added ${newest} has all that the database needs.` : ''} Keep both sides' changes in the contract source, so nothing ${names.length === 1 ? newest : 'the missing migrations'} added is lost. Then run \`${cliCommand(invocation, 'contract emit')}\``;
  const onlyDbUpdate = found.change?.includes('migrate') === false;
  if (found.signatureHash === found.targetHash) {
    if (onlyDbUpdate) {
      return [
        chooseAction(
          `${merge}. The database is already at the target, so there is nothing to apply`,
        ),
      ];
    }
    return [
      chooseAction(
        endsAtNewest
          ? `${merge} and deploy again. The database is already at the target, so it needs no new migration`
          : `${merge} and deploy again`,
      ),
    ];
  }
  const planAgain = `Plan your change again on top, from ${newest} or the last migration the merge brought after it`;
  const plan = cliCommand(invocation, 'migration plan', [
    '--from',
    shellQuoted(newest),
    '--name',
    '<name>',
  ]);
  const refToMove = targetRefName === DATABASE_REF ? undefined : targetRefName;
  const pointTheRef =
    refToMove === undefined
      ? undefined
      : `if \`${refToMove}\` deploys to this database, point it at the new migration with \`${refSetToNewMigration(invocation, refToMove)}\``;
  const moveAnyRef =
    targetRefName === undefined
      ? [`${MOVE_THE_DEPLOYED_REF} with \`${refSetToNewMigration(invocation)}\``]
      : [];
  if (onlyDbUpdate) {
    return [
      chooseAction(merge),
      runCommandAction(
        pointTheRef === undefined
          ? [planAgain, ...moveAnyRef].join('. ')
          : `${planAgain}, then ${pointTheRef}`,
        plan,
      ),
      runCommandAction(
        "Preview the change, since this database's change policy permits only db update. Apply it only if the preview drops nothing you or another branch needs, and make your own data changes by hand, because db update runs none",
        cliCommand(invocation, 'db update', [
          ...(refToMove === undefined ? [] : ['--to', shellQuoted(refToMove)]),
          '--dry-run',
        ]),
      ),
    ];
  }
  const copy = 'copy your data changes into its migration.ts';
  const namedAnotherTarget =
    targetRefName === DATABASE_REF ||
    found.targetHash !== owner.emittedContractHash ||
    invocation.rerunArgs?.includes('--to') === true;
  const deployWithoutTo = namedAnotherTarget
    ? `deploy without \`--to\`: \`${dbMigrateToEmitted(invocation)}\``
    : undefined;
  const last = pointTheRef ?? (targetRefName === DATABASE_REF ? deployWithoutTo : undefined);
  return [
    chooseAction(merge),
    runCommandAction(
      [
        `${planAgain}. Before you deploy, ${last === undefined ? `${copy} and run that file` : `${copy}, run that file, and ${last}`}`,
        ...moveAnyRef,
        ...(targetRefName === undefined && deployWithoutTo !== undefined
          ? [`Then ${deployWithoutTo}`]
          : []),
        ...(endsAtNewest
          ? []
          : [
              'The deploy may still be refused, because the database was moved again after that migration; the error then says what is left',
            ]),
      ].join('. '),
      plan,
    ),
  ];
}

/** The recovery of `advice` for a migration no other branch has: `db update` only as a dry run, and never as the next step of a sequence. */
function whenPlannedAgainOrDeleted(
  { names, newest }: MissingMigrations,
  advice: ApplicationAdvice,
): NextAction {
  const condition =
    names.length === 1
      ? `Only if ${newest} was planned again under another name, or deleted on purpose`
      : 'Only if the missing migrations were planned again under other names, or deleted on purpose';
  return advice.kind === 'reconcile'
    ? runCommandAction(
        `${condition}: db update moves the database to the target, and drops everything the target contract does not have, with its rows. Preview the changes`,
        advice.dryRun,
      )
    : chooseAction(`${condition}: ${lowerFirst(advice.text)}`);
}

function lowerFirst(text: string): string {
  return `${text.charAt(0).toLowerCase()}${text.slice(1)}`;
}

function missingMigrationsAdvice(
  found: ContractSignatureOutsideGraph,
  owner: SpaceOwner & { readonly kind: 'application' },
  missing: MissingMigrations,
  advice: ApplicationAdvice,
): Advice {
  const nextActions = [
    runCommandAction('Fetch every branch', 'git fetch --all'),
    findTheBranch(found, missing),
    ...mergeThenPlanAgain(found, owner, missing),
    whenPlannedAgainOrDeleted(missing, advice),
  ];
  return {
    fix: actionsAsText(nextActions),
    nextActions,
  };
}

const UNLESS_DISPOSABLE_HISTORY =
  'Unless its history does not need to be kept, as for a preview database, author';

/**
 * How the advice to author migrations begins, or undefined when it offers `db update` instead: by
 * the policy declared for the database, or, when there is none, by what changed it last. A ledger row
 * without a migration name is a `db update` or `db init`.
 */
function authorMigrationsLead(
  { declaredChange, ledger, targetRefName }: ContractSignatureOutsideGraph,
  change: readonly ChangeStrategy[],
): string | undefined {
  if (!change.includes('reconcile')) {
    return "This database's change policy permits only migrations. Author";
  }
  if (declaredChange !== undefined) {
    return declaredChange.includes('reconcile')
      ? undefined
      : `${targetRefName ?? 'The ref'} declares that its database changes only through migrations. Author`;
  }
  const last = ledger?.at(-1);
  if (last === undefined) {
    return `Nothing this database records shows how it is changed. ${UNLESS_DISPOSABLE_HISTORY}`;
  }
  return last.migrationName === ''
    ? undefined
    : `This database has been changed by migrations. ${UNLESS_DISPOSABLE_HISTORY}`;
}

/** How a database gets back onto the graph without the missing migrations, if any, by its change policy or, when none is declared, by how it has been changed. */
type ApplicationAdvice =
  | { readonly kind: 'reconcile'; readonly dryRun: string; readonly apply: string }
  | { readonly kind: 'author'; readonly text: string }
  | { readonly kind: 'policies-unreadable'; readonly text: string };

function applicationAdvice(
  found: ContractSignatureOutsideGraph,
  owner: SpaceOwner & { readonly kind: 'application' },
  history: LedgerAfterGraph | undefined,
): ApplicationAdvice {
  if (found.change === undefined) {
    return {
      kind: 'policies-unreadable',
      text: "The database's change policy cannot be read, so the way back onto the graph cannot be chosen. Have whoever owns the database make its policies readable first.",
    };
  }
  const from =
    history?.lastGraphHash ??
    (found.graph.nodes.size === 0
      ? 'the empty contract'
      : 'the nearest contract in the migration graph');
  if (found.signatureHash === found.targetHash) {
    return {
      kind: 'author',
      text: `The database is already at the target, but no migration ends there. Author a migration from ${from} to ${found.targetHash}, commit it, and deploy again.`,
    };
  }
  const lead = authorMigrationsLead(found, found.change);
  if (lead !== undefined) {
    return {
      kind: 'author',
      text: `${lead} migrations that bring it back onto the graph: one from ${from} to its current contract, then one from there to ${found.targetHash}. Commit them and deploy again.`,
    };
  }
  const toTarget = reconcileArgs(found, owner);
  if (toTarget === undefined) {
    return {
      kind: 'author',
      text: `Plan a migration from ${from} to the database's current contract, then one to ${found.targetHash}, commit them, and deploy again.`,
    };
  }
  return {
    kind: 'reconcile',
    dryRun: cliCommand(found.invocation, 'db update', [...toTarget, '--dry-run']),
    apply: cliCommand(found.invocation, 'db update', toTarget),
  };
}

const RECONCILE =
  'Only if the preview drops nothing you or another branch needs, reconcile the database';

/** The advice when the graph lacks a migration the database applied because its files could not be read: any other recovery would act on an incomplete graph. */
function repairFirstAdvice(): Advice {
  const repair =
    'Repair the migration that could not be read first, as its own warning says, then run this command again';
  return { fix: `${repair}.`, nextActions: [chooseAction(repair)] };
}

function printedAdvice(advice: ApplicationAdvice): Advice {
  switch (advice.kind) {
    case 'reconcile':
      return {
        fix: [
          `${MOVE_WITHOUT_RESET} Preview the changes, and ${lowerFirst(RECONCILE)}:`,
          `  ${advice.dryRun}`,
          `  ${advice.apply}`,
        ].join('\n'),
        nextActions: [
          runCommandAction(`${MOVE_WITHOUT_RESET} Preview the changes`, advice.dryRun),
          runCommandAction(RECONCILE, advice.apply),
        ],
      };
    case 'author':
      return { fix: advice.text, nextActions: [chooseAction(advice.text)] };
    case 'policies-unreadable':
      return { fix: advice.text, nextActions: [] };
  }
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
    found.ledger === undefined
      ? undefined
      : ledgerAfterGraph(found.ledger, found.graph, found.unreadableMigrations ?? []);
  const unreadable = inLastOrder(
    (found.ledger ?? []).map((applied) => applied.migrationName),
  ).filter((name) => found.unreadableMigrations?.includes(name) === true);
  const directory = printedPath(invocation, join(found.migrationsDir, spaceId));
  const signed = signedByEarlierRelease(found);
  const earlier = earlierReleaseOf(found);
  const missing = unreadable.length > 0 ? undefined : missingMigrationsOf(found, history);
  const cause =
    signed !== undefined
      ? signed.cause
      : unreadable.length > 0
        ? `The database applied ${whichIs(unreadable, 'is on disk but could not be read', 'are on disk but could not be read')}.`
        : earlier !== undefined
          ? earlierReleaseCause(owner, earlier)
          : owner.kind === 'extension'
            ? extensionCause(spaceId)
            : history === undefined
              ? CAUSE_UNKNOWN
              : historySentence(history);
  const why =
    missing === undefined
      ? `The database's contract signature names ${signatureHash}, which no migration in ${directory} starts or ends at. ${cause}`
      : missingMigrationsWhy(found, missing, history, directory);
  const adviceFor = (application: SpaceOwner & { readonly kind: 'application' }) => {
    const recovery = applicationAdvice(found, application, history);
    return missing === undefined
      ? printedAdvice(recovery)
      : missingMigrationsAdvice(found, application, missing, recovery);
  };
  const advice =
    signed ??
    (unreadable.length > 0
      ? repairFirstAdvice()
      : owner.kind === 'extension'
        ? extensionAdvice(found)
        : adviceFor(owner));
  return new ActionableCliError(
    'MIGRATION.SIGNATURE_NOT_IN_GRAPH',
    missing === undefined
      ? 'The database is at a contract that is not in the migration graph'
      : missing.names.length === 1
        ? 'The database has a migration that this checkout does not have'
        : 'The database has migrations that this checkout does not have',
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
          : {
              missingMigrations:
                history?.lastGraphHash === undefined ? [] : [...history.missingMigrations],
            }),
      },
    },
  );
}
