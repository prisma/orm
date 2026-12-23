import { exec } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'pathe';
import { findNearestPnpmWorkspaceFile } from '../commands/init/detect-pnpm-catalog';
import { errorInitInvalidPnpmWorkspace, errorInitWriteFailed } from '../commands/init/errors';
import {
  type EsbuildSkipPlan,
  PnpmWorkspaceParseError,
  planEsbuildSkip,
} from '../commands/init/hygiene-pnpm-workspace';
import { replaceFile } from './init-packages';
import type { InitNote, InitWarning } from './init-warnings';

const WORKSPACE_FILE = 'pnpm-workspace.yaml';

/** The first pnpm that fails an install on a build script nobody has allowed or skipped. */
const FIRST_STRICT_MAJOR = 11;

/** The two questions init asks pnpm, as whole commands with nothing to quote. */
export type PnpmQuery = 'pnpm --version' | 'pnpm root --workspace-root';

/**
 * The last line pnpm answers in the project at `cwd`; `undefined` when it fails or cannot be started.
 * Rejects with the signal's reason when `signal` aborts, so a cancelled run never acts on an answer.
 */
export type AskPnpm = (
  query: PnpmQuery,
  cwd: string,
  signal: AbortSignal,
) => Promise<string | undefined>;

/** Asks through the system's shell, because on Windows `pnpm` can be a `pnpm.cmd`, which only a shell runs. */
export const askPnpm: AskPnpm = (query, cwd, signal) =>
  new Promise((resolve, reject) => {
    const child = exec(query, { cwd, signal, windowsHide: true }, (error, stdout) => {
      if (signal.aborted) reject(signal.reason);
      else resolve(error === null ? stdout.trim().split(/\r?\n/).at(-1) : undefined);
    });
    child.stdin?.end();
  });

export type BuildScriptSettingLocation =
  /** The `pnpm-workspace.yaml` pnpm reads for the project, whether or not it exists yet. */
  | { readonly kind: 'file'; readonly path: string }
  /**
   * The project's pnpm is older than 11. By default it only warns about build scripts, and 9 and 10.0 refuse
   * every command beside a file with no `packages`.
   */
  | { readonly kind: 'not-needed' }
  /** pnpm did not say its version. */
  | { readonly kind: 'unanswered' };

export type LocateBuildScriptSetting = (
  cwd: string,
  signal: AbortSignal,
) => Promise<BuildScriptSettingLocation>;

export function createLocateBuildScriptSetting(ask: AskPnpm): LocateBuildScriptSetting {
  return async (cwd, signal) => {
    const major = Number.parseInt((await ask('pnpm --version', cwd, signal)) ?? '', 10);
    if (Number.isNaN(major)) return { kind: 'unanswered' };
    if (major < FIRST_STRICT_MAJOR) return { kind: 'not-needed' };

    const own = join(cwd, WORKSPACE_FILE);
    const nearest = findNearestPnpmWorkspaceFile(cwd);
    if (nearest === null || nearest === own) return { kind: 'file', path: own };
    // pnpm ignores the settings of a workspace above that does not list the project as a member. It
    // also fails to answer beside a file it cannot read, which is then the one to report.
    const isMember = (await ask('pnpm root --workspace-root', cwd, signal)) !== undefined;
    return { kind: 'file', path: isMember || !isEditable(nearest) ? nearest : own };
  };
}

export const locateBuildScriptSetting = createLocateBuildScriptSetting(askPnpm);

export const VERSION_UNREAD: InitWarning = {
  code: 'CLI.INIT_PNPM_BUILD_SCRIPT_UNDECIDED',
  summary:
    'init could not read the version of pnpm (`pnpm --version`), so it left pnpm-workspace.yaml alone. pnpm 11 and later fail the install on esbuild, which the prisma package brings, until its build script (a script a package runs when it is installed) is allowed or skipped. If the install stops on esbuild, add `esbuild: false` under `allowBuilds` in pnpm-workspace.yaml and run init again.',
};

function isEditable(path: string): boolean {
  try {
    planEsbuildSkip(readFileSync(path, 'utf-8'));
    return true;
  } catch (error) {
    if (error instanceof PnpmWorkspaceParseError) return false;
    throw error;
  }
}

/** A `pnpm-workspace.yaml` to write; `name` is its path as init reports it, relative to the project. */
export interface BuildScriptSettingWrite {
  readonly path: string;
  readonly name: string;
  readonly content: string;
}

/** What init does about esbuild's build script: a file to write, a warning, or nothing when the project has decided. */
export type BuildScriptSettingPlan =
  | { readonly kind: 'write'; readonly write: BuildScriptSettingWrite }
  | { readonly kind: 'warn'; readonly warning: InitWarning }
  | { readonly kind: 'nothing' };

export function planBuildScriptSetting(
  cwd: string,
  file: BuildScriptSettingLocation,
): BuildScriptSettingPlan {
  if (file.kind === 'not-needed') return { kind: 'nothing' };
  if (file.kind === 'unanswered') return { kind: 'warn', warning: VERSION_UNREAD };
  const { path } = file;
  const name = relative(cwd, path);
  let skip: EsbuildSkipPlan;
  try {
    skip = planEsbuildSkip(existsSync(path) ? readFileSync(path, 'utf-8') : undefined);
  } catch (error) {
    if (error instanceof PnpmWorkspaceParseError) {
      throw errorInitInvalidPnpmWorkspace({ path: name, cause: error.message });
    }
    throw error;
  }
  switch (skip.kind) {
    case 'decided':
      return { kind: 'nothing' };
    case 'decided-for-versions':
      return { kind: 'warn', warning: esbuildVersionsOnly(name, skip.entries) };
    case 'shared':
      return { kind: 'warn', warning: allowBuildsShared(name) };
    case 'edit':
      return { kind: 'write', write: { path, name, content: skip.content } };
  }
}

function allowBuildsShared(name: string): InitWarning {
  return {
    code: 'CLI.INIT_PNPM_BUILD_SCRIPT_UNDECIDED',
    summary: `init left allowBuilds in ${name} alone, because it could not add a line there without changing other values, such as one that shares allowBuilds through a YAML anchor or alias. pnpm 11 and later fail the install on esbuild, which the prisma package brings, until its build script (a script a package runs when it is installed) is allowed or skipped. If the install stops on esbuild, give allowBuilds in ${name} a list of its own, not an alias, with \`esbuild: false\` in it, and run init again.`,
  };
}

function esbuildVersionsOnly(name: string, entries: readonly string[]): InitWarning {
  const listed = entries.map((entry) => `\`${entry}\``).join(', ');
  return {
    code: 'CLI.INIT_PNPM_BUILD_SCRIPT_UNDECIDED',
    summary: `allowBuilds in ${name} decides about esbuild's build script only for ${listed}, so init left it alone. The prisma package can bring another version, and pnpm then fails the install. If it stops on esbuild, add the version pnpm names to allowBuilds, or \`esbuild: false\`, which skips the script for every version, the ones you allow included.`,
  };
}

export function writeBuildScriptSetting(
  { path, name, content }: BuildScriptSettingWrite,
  before: Pick<Parameters<typeof errorInitWriteFailed>[0], 'filesWritten' | 'filesRenamed'>,
): InitNote {
  try {
    if (existsSync(path)) {
      replaceFile(path, content);
    } else {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content, 'utf-8');
    }
  } catch (error) {
    throw errorInitWriteFailed({
      path: name,
      cause: error instanceof Error ? error.message : String(error),
      ...before,
    });
  }
  return {
    code: 'CLI.INIT_PNPM_BUILD_SCRIPT_SKIPPED',
    summary: `Set allowBuilds.esbuild to false in ${name}. pnpm 11 and later fail an install until each package's build script (a script a package runs when it is installed) is allowed or skipped. The prisma package brings esbuild, which works without its script; set the line to true if the project needs it to run.`,
  };
}
