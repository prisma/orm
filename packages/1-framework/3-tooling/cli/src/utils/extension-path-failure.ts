import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import {
  errorNoInvariantPath,
  type MigrationToolsError,
  type NoInvariantPathInput,
  noInvariantPathOf,
} from '@internal/migration-tools/errors';
import {
  type ActionableCliError,
  errorPathUnreachable,
  type PathUnreachableAdvice,
} from './cli-errors';
import { chooseAction, runCommandAction } from './next-actions';
import {
  type CliInvocation,
  cliCommand,
  dbMigrateRerun,
  quotedInvariants,
} from './printed-command';

/** An extension space a command could not bring to its head, and the command that tried. */
export interface UnplannableExtensionSpace {
  readonly spaceId: string;
  /** The contract the space's signature names, or the empty contract's hash when it has none. */
  readonly fromHash: string;
  readonly targetHash: string;
  readonly command: 'db init' | 'db update' | 'db migrate';
  readonly invocation: CliInvocation;
}

function startText(fromHash: string): string {
  return fromHash === EMPTY_CONTRACT_HASH
    ? 'the empty contract (the space has no contract signature)'
    : `the contract its contract signature names ("${fromHash}")`;
}

const INSTALL_MATCHING =
  'Install a version of the extension whose migrations start from the contract the database is at';
const INSTALL_PROVIDING =
  'Install a version of the extension whose migrations provide these data changes';
const INSTALL_WITH_MIGRATIONS = 'Install a version of the extension that ships its migrations';

function comeWithTheExtension(spaceId: string): string {
  return `The migrations of extension space "${spaceId}" come with the extension.`;
}

/** The way out for an extension space: only another version of the extension changes its migrations. */
function extensionAdvice(
  space: Pick<UnplannableExtensionSpace, 'spaceId' | 'command' | 'invocation'>,
  install: string = INSTALL_MATCHING,
): PathUnreachableAdvice {
  const rerun =
    space.command === 'db migrate'
      ? dbMigrateRerun(space.invocation)
      : cliCommand(space.invocation, space.command);
  const list = cliCommand(space.invocation, 'migration list', ['--space', space.spaceId]);
  return {
    nextActions: [
      chooseAction(install),
      runCommandAction(`List the migrations of extension space "${space.spaceId}"`, list),
      runCommandAction(`Then run ${space.command} again`, rerun),
    ],
  };
}

/** `MIGRATION.PATH_UNREACHABLE` for an extension space whose migrations do not lead from where the database is to the extension's head. */
export function errorExtensionPathUnreachable(
  space: UnplannableExtensionSpace,
): ActionableCliError {
  return errorPathUnreachable(
    {
      summary: `Cannot resolve apply path for extension space "${space.spaceId}"`,
      why: `No path in the on-disk migration graph for extension space "${space.spaceId}" leads from ${startText(space.fromHash)} to the on-disk head ref hash "${space.targetHash}". ${comeWithTheExtension(space.spaceId)}`,
      meta: {
        kind: 'pathUnreachable',
        spaceId: space.spaceId,
        fromHash: space.fromHash,
        targetHash: space.targetHash,
      },
    },
    extensionAdvice(space),
  );
}

/** `MIGRATION.PATH_UNREACHABLE` for an extension space that declares storage Prisma manages and ships no migrations to create it. */
export function errorExtensionNeverPlanned(
  space: Pick<UnplannableExtensionSpace, 'spaceId' | 'targetHash' | 'command' | 'invocation'>,
): ActionableCliError {
  return errorPathUnreachable(
    {
      summary: `No on-disk migrations for extension space "${space.spaceId}"`,
      why: `Extension space "${space.spaceId}" declares storage that Prisma manages, but the extension ships no migrations for it, and its head ref targets "${space.targetHash}". ${comeWithTheExtension(space.spaceId)}`,
      meta: { kind: 'neverPlanned', spaceId: space.spaceId, targetHash: space.targetHash },
    },
    extensionAdvice(space, INSTALL_WITH_MIGRATIONS),
  );
}

/**
 * `MIGRATION.NO_INVARIANT_PATH` for an extension space whose migrations reach the extension's head
 * from where the database is, but not through the ones that provide the invariants its head requires.
 */
export function errorExtensionNoInvariantPath(
  space: UnplannableExtensionSpace & Pick<NoInvariantPathInput, 'required' | 'unsatisfied'>,
): MigrationToolsError {
  const path = noInvariantPathOf(space);
  const start =
    space.fromHash === EMPTY_CONTRACT_HASH
      ? startText(space.fromHash)
      : `the contract its signature names ("${space.fromHash}")`;
  const requires = `Extension space "${space.spaceId}" requires data changes its contract signature does not record`;
  const from = `through its migrations from ${start}`;
  const why =
    path.missing.length > 0
      ? `${requires}: ${quotedInvariants(path.missing)}. No path ${from} provides them.`
      : `${requires}: ${quotedInvariants(path.required)}. Each one is on some path ${from}, but no single path has them all.`;
  return errorNoInvariantPath(path, {
    extension: { why: `${why} ${comeWithTheExtension(space.spaceId)}` },
    ...extensionAdvice(space, INSTALL_PROVIDING),
  });
}
