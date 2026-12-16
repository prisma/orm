import { readFileSync, writeFileSync } from 'node:fs';
import type { PackageOperations } from '@prisma/cli-engine';
import type { CliStructuredError } from '@prisma/cli-engine/protocol';
import { join } from 'pathe';

const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies'] as const;

/**
 * Packages init never lists in the project, though `@prisma/orm-toolchain` names them as peers. The
 * engine reaches the project through `prisma`, which depends on it at the exact version it runs on,
 * so the config is created by the engine copy that reads it. A line the project already has is left
 * as it is, with a warning that it can go.
 */
export const PROVIDED_BY_CLI: ReadonlySet<string> = new Set(['@prisma/cli-engine']);

/**
 * Adds the runtime and development dependencies through the engine's package manager. Returns the
 * first failure it reports, or `undefined` when both installs succeed.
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
    if (packages.length === 0) {
      continue;
    }
    const installed = await ctx.packages.install({
      packages,
      cwd: ctx.cwd,
      ...(dev ? { dev } : {}),
    });
    if (!installed.ok) {
      return installed.failure;
    }
  }
  return undefined;
}

/**
 * Writes each line into the project's `package.json`, in the field that already lists the package,
 * else `devDependencies` for a name in `devNames` and `dependencies` for the rest. Returns whether
 * the file changed.
 */
export function writeDependencyLines(
  cwd: string,
  lines: ReadonlyMap<string, string>,
  devNames: ReadonlySet<string>,
): boolean {
  const path = join(cwd, 'package.json');
  const text = readFileSync(path, 'utf-8');
  const manifest: Record<string, unknown> = JSON.parse(text);
  let changed = false;
  for (const [name, line] of lines) {
    const field =
      DEPENDENCY_FIELDS.find((candidate) => sectionOf(manifest, candidate)[name] !== undefined) ??
      (devNames.has(name) ? 'devDependencies' : 'dependencies');
    const section = sectionOf(manifest, field);
    if (section[name] === line) continue;
    manifest[field] = { ...section, [name]: line };
    changed = true;
  }
  if (changed) {
    const indent = /^([ \t]+)"/m.exec(text)?.[1] ?? 2;
    writeFileSync(
      path,
      `${JSON.stringify(manifest, null, indent)}${text.endsWith('\n') ? '\n' : ''}`,
    );
  }
  return changed;
}

function sectionOf(manifest: Record<string, unknown>, field: string): Record<string, unknown> {
  const section = manifest[field];
  return typeof section === 'object' && section !== null && !Array.isArray(section)
    ? { ...section }
    : {};
}
