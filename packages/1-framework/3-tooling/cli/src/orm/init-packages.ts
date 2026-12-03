import type { PackageOperations } from '@prisma/cli-engine';
import type { CliStructuredError } from '@prisma/cli-engine/protocol';
import { addGroups } from '../commands/init/detect-package-manager';

/**
 * Packages init never lists in the project, though `@prisma/orm-toolchain` names them as peers. The
 * engine reaches the project through `prisma`, which depends on it at the exact version it runs on,
 * so the config is created by the engine copy that reads it. A line the project already has is left
 * as it is, with a warning that it can go.
 */
export const PROVIDED_BY_CLI: ReadonlySet<string> = new Set(['@prisma/cli-engine']);

/**
 * Adds the runtime and development dependencies through the engine's package manager, each in the
 * groups of {@link addGroups}, so a spec at an exact version is saved exactly. Returns the first
 * failure it reports, or `undefined` when every install succeeds.
 */
export async function installProjectDependencies(ctx: {
  readonly packages: PackageOperations;
  readonly cwd: string;
  readonly deps: readonly string[];
  readonly devDeps: readonly string[];
}): Promise<CliStructuredError | undefined> {
  for (const [packages, dev] of [
    [ctx.deps, false],
    [ctx.devDeps, true],
  ] as const) {
    for (const group of addGroups(packages)) {
      const installed = await ctx.packages.install({
        packages: group.packages,
        cwd: ctx.cwd,
        ...(dev ? { dev } : {}),
        ...(group.exact ? { exact: true } : {}),
      });
      if (!installed.ok) {
        return installed.failure;
      }
    }
  }
  return undefined;
}
