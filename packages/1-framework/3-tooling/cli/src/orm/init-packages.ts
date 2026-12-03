import { ifDefined } from '@internal/utils/defined';
import type { PackageOperations } from '@prisma/cli-engine';
import { CliStructuredError } from '@prisma/cli-engine/protocol';
import { formatAddCommands, type PackageManager } from '../commands/init/detect-package-manager';
import { runCommandsAction } from '../utils/next-actions';
import { groupByExactness } from './init-version-lines';

/**
 * Packages init never lists in the project, though `@prisma/orm-toolchain` names them as peers. The
 * engine reaches the project through `prisma`, which depends on it at the exact version it runs on,
 * so the config is created by the engine copy that reads it. A line the project already has is left
 * as it is, with a warning that it can go.
 */
export const PROVIDED_BY_CLI: ReadonlySet<string> = new Set(['@prisma/cli-engine']);

/**
 * Adds the runtime and development dependencies through the engine's package manager, each group
 * of {@link groupByExactness} in its own call, so a spec at an exact version is saved exactly.
 * Returns the first failure, with the commands for the calls it did not reach added to its next
 * actions, or `undefined` when every install succeeds.
 */
export async function installProjectDependencies(ctx: {
  readonly packages: PackageOperations;
  readonly cwd: string;
  readonly packageManager: PackageManager;
  readonly deps: readonly string[];
  readonly devDeps: readonly string[];
}): Promise<CliStructuredError | undefined> {
  const calls = [
    ...groupByExactness(ctx.deps).map((group) => ({ ...group, dev: false })),
    ...groupByExactness(ctx.devDeps).map((group) => ({ ...group, dev: true })),
  ];
  for (const [index, call] of calls.entries()) {
    const installed = await ctx.packages.install({
      packages: call.packages,
      cwd: ctx.cwd,
      ...(call.dev ? { dev: true } : {}),
      ...(call.exact ? { exact: true } : {}),
    });
    if (!installed.ok) {
      const notReached = calls
        .slice(index + 1)
        .flatMap((later) =>
          formatAddCommands(ctx.packageManager, later.packages, { dev: later.dev }),
        );
      return notReached.length === 0
        ? installed.failure
        : withNotReachedAction(installed.failure, notReached);
    }
  }
  return undefined;
}

function withNotReachedAction(
  failure: CliStructuredError,
  commands: readonly string[],
): CliStructuredError {
  return new CliStructuredError(failure.code, failure.message, {
    severity: failure.severity,
    nextActions: [
      ...failure.nextActions,
      runCommandsAction('Then add the packages init did not reach', commands),
    ],
    diagnostics: failure.diagnostics,
    ...ifDefined('why', failure.why),
    ...ifDefined('where', failure.where),
    ...ifDefined('meta', failure.meta),
    ...ifDefined('docsUrl', failure.docsUrl),
    cause: failure,
  });
}
