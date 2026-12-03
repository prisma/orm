import { existsSync } from 'node:fs';
import { detect, getUserAgent } from 'package-manager-detector/detect';
import { join } from 'pathe';
import { exactVersionOf } from '../../orm/init-version-lines';

export type PackageManager = 'pnpm' | 'npm' | 'yarn' | 'bun' | 'deno';

const KNOWN: ReadonlySet<string> = new Set<PackageManager>(['pnpm', 'npm', 'yarn', 'bun', 'deno']);

function isPackageManager(name: string): name is PackageManager {
  return KNOWN.has(name);
}

/**
 * Resolves the package manager `init` should drive for `add` / `install`
 * commands. Tries, in order:
 *
 *  1. **`detect()`** — walks up from `cwd` looking for a lockfile, the
 *     `packageManager` field, the `devEngines.packageManager` field, or
 *     install metadata. This is the right answer whenever the user is
 *     anywhere inside an existing project, including a deep workspace
 *     subdirectory.
 *
 *  2. **`getUserAgent()`** — parses `npm_config_user_agent`, the env var
 *     every PM sets when it spawns a script. This catches the
 *     bare-directory case where there's no project to walk up to but the
 *     user invoked us via `pnpm dlx prisma@latest orm init` / `bunx
 *     prisma@latest orm init` / `yarn dlx …`. Same signal used by every
 *     `create-*` tool in the ecosystem (`create-vite`, `create-next-app`,
 *     `create-astro`, `@antfu/ni`, …).
 *
 *  3. **`npm`** — final fallback. Always present alongside Node.
 */
export async function detectPackageManager(cwd: string): Promise<PackageManager> {
  const detected = await detect({ cwd });
  if (detected && isPackageManager(detected.name)) {
    return detected.name;
  }
  const userAgent = getUserAgent();
  if (userAgent !== null && isPackageManager(userAgent)) {
    return userAgent;
  }
  return 'npm';
}

export function hasProjectManifest(cwd: string): boolean {
  return (
    existsSync(join(cwd, 'package.json')) ||
    existsSync(join(cwd, 'deno.json')) ||
    existsSync(join(cwd, 'deno.jsonc'))
  );
}

export function formatRunCommand(pm: PackageManager, bin: string, args: string): string {
  if (pm === 'npm') {
    return `npx ${bin} ${args}`;
  }
  if (pm === 'deno') {
    return `deno run npm:${bin} ${args}`;
  }
  return `${pm} ${bin} ${args}`;
}

export function formatRunScriptCommand(pm: PackageManager, scriptName: string): string {
  switch (pm) {
    case 'deno':
      return `deno task ${scriptName}`;
    case 'bun':
      return `bun run ${scriptName}`;
    case 'pnpm':
      return `pnpm run ${scriptName}`;
    case 'yarn':
      return `yarn run ${scriptName}`;
    default:
      return `npm run ${scriptName}`;
  }
}

/** The command that installs what `package.json` already lists. */
export function formatInstallCommand(pm: PackageManager): string {
  return `${pm} install`;
}

export function formatRemoveCommand(pm: PackageManager, packages: readonly string[]): string {
  const verb = pm === 'npm' ? 'uninstall' : 'remove';
  return [pm, verb, ...packages].join(' ');
}

const SHELL_SPECIAL = /[\s<>|&^*"'`$;()]|^~|@~/;

/**
 * A package spec as a printed command carries it: in double quotes when a shell would read one of
 * its characters (a space, `<`, `>`, `|`, `&`, `^`, `*`, a quote, or a leading `~`), as in a range
 * such as `>=1.7.6 <1.8.0` or `^8.20.0`. Double quotes work in POSIX shells, `cmd.exe` and
 * PowerShell. A plain name or version stays as it is.
 */
export function quoteSpec(spec: string): string {
  return SHELL_SPECIAL.test(spec) ? `"${spec.replaceAll('"', '\\"')}"` : spec;
}

/** Whether a spec names one exact version, as `@prisma/orm-postgres@8.0.0-rc.28` does. */
export function isExactSpec(spec: string): boolean {
  const at = spec.lastIndexOf('@');
  return at > 0 && exactVersionOf(spec.slice(at + 1)) !== undefined;
}

/**
 * Specs in the groups an add saves them in: those naming one exact version, which the package
 * manager is told to save exactly, then the rest, saved as given. npm's flag would turn a range
 * into the version it resolves, so the two never share a command. Empty groups are left out.
 */
export function addGroups(
  packages: readonly string[],
): { readonly packages: readonly string[]; readonly exact: boolean }[] {
  return [
    { packages: packages.filter(isExactSpec), exact: true },
    { packages: packages.filter((spec) => !isExactSpec(spec)), exact: false },
  ].filter((group) => group.packages.length > 0);
}

/** deno writes the spec as given and rejects `--save-exact`. */
const SAVE_EXACT_FLAG: Record<PackageManager, readonly string[]> = {
  npm: ['--save-exact'],
  pnpm: ['--save-exact'],
  yarn: ['--exact'],
  bun: ['--exact'],
  deno: [],
};

function addArgs(pm: PackageManager, devFlags: readonly string[], packages: readonly string[]) {
  const exact = packages.length > 0 && packages.every(isExactSpec) ? SAVE_EXACT_FLAG[pm] : [];
  const specs = pm === 'deno' ? packages.map((p) => `npm:${p}`) : packages;
  return ['add', ...devFlags, ...exact, ...specs.map(quoteSpec)];
}

/**
 * The arguments of a printed add command; each spec is quoted with {@link quoteSpec}. When every
 * spec names an exact version, the command carries the package manager's flag to save it exactly.
 */
export function formatAddArgs(pm: PackageManager, packages: readonly string[]): string[] {
  return addArgs(pm, [], packages);
}

/** The arguments of a printed add command for development dependencies, as {@link formatAddArgs} builds them. */
export function formatAddDevArgs(pm: PackageManager, packages: readonly string[]): string[] {
  return addArgs(pm, [pm === 'deno' ? '--dev' : '-D'], packages);
}

/**
 * The printed command that adds `packages` as the install does: one add per group of
 * {@link addGroups}, joined with `&&`.
 */
export function formatAddCommand(
  pm: PackageManager,
  packages: readonly string[],
  options: { readonly dev?: boolean } = {},
): string {
  const format = options.dev === true ? formatAddDevArgs : formatAddArgs;
  return addGroups(packages)
    .map((group) => [pm, ...format(pm, group.packages)].join(' '))
    .join(' && ');
}
