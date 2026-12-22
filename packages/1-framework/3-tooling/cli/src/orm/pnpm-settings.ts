import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { PackageManagerRunner } from '@prisma/cli-engine';
import { dirname, join, relative } from 'pathe';
import { findNearestPnpmWorkspaceFile } from '../commands/init/detect-pnpm-catalog';
import { errorInitInvalidPnpmWorkspace, errorInitWriteFailed } from '../commands/init/errors';
import {
  PnpmWorkspaceParseError,
  skipEsbuildBuildScript,
} from '../commands/init/hygiene-pnpm-workspace';
import { replaceFile } from './init-packages';
import type { InitNote } from './init-warnings';
import { runPackageManager } from './package-manager-runner';

const WORKSPACE_FILE = 'pnpm-workspace.yaml';

/** The first pnpm that fails an install on a build script nobody has allowed or skipped. */
const FIRST_STRICT_MAJOR = 11;

/**
 * The `pnpm-workspace.yaml` whose `allowBuilds` pnpm applies to the project at `cwd`, whether or not
 * it exists yet. `undefined` when the project's pnpm is older than 11 or does not answer: those
 * versions only warn about build scripts, and 9 and 10.0 refuse every command beside a file with no
 * `packages`.
 */
export type FindPnpmSettingsFile = (
  cwd: string,
  signal: AbortSignal,
) => Promise<string | undefined>;

export function createFindPnpmSettingsFile(run: PackageManagerRunner): FindPnpmSettingsFile {
  return async (cwd, signal) => {
    const ask = async (args: readonly string[]): Promise<string | undefined> => {
      let stdout = '';
      const { exitCode } = await run({
        file: 'pnpm',
        args,
        cwd,
        signal,
        onOutput: (channel, chunk) => {
          if (channel === 'data') stdout += chunk;
        },
      });
      return exitCode === 0 ? stdout.trim().split(/\r?\n/).at(-1) : undefined;
    };

    const major = Number.parseInt((await ask(['--version'])) ?? '', 10);
    if (!(major >= FIRST_STRICT_MAJOR)) return undefined;

    const own = join(cwd, WORKSPACE_FILE);
    const nearest = findNearestPnpmWorkspaceFile(cwd);
    if (nearest === null || nearest === own) return own;
    // pnpm ignores the settings of a workspace above that does not list the project as a member.
    const rootModules = await ask(['root', '--workspace-root']);
    if (rootModules !== undefined) return join(dirname(rootModules), WORKSPACE_FILE);
    return isEditable(nearest) ? own : nearest;
  };
}

export const findPnpmSettingsFile = createFindPnpmSettingsFile(runPackageManager);

function isEditable(path: string): boolean {
  try {
    skipEsbuildBuildScript(readFileSync(path, 'utf-8'));
    return true;
  } catch (error) {
    if (error instanceof PnpmWorkspaceParseError) return false;
    throw error;
  }
}

/** A `pnpm-workspace.yaml` to write; `name` is its path as init reports it, relative to the project. */
export interface PnpmSettingsWrite {
  readonly path: string;
  readonly name: string;
  readonly content: string;
}

/** What skipping esbuild's build script changes in the file at `path`; `undefined` when the project has already decided. */
export function planEsbuildScriptSkipped(cwd: string, path: string): PnpmSettingsWrite | undefined {
  const name = relative(cwd, path);
  try {
    const content = skipEsbuildBuildScript(
      existsSync(path) ? readFileSync(path, 'utf-8') : undefined,
    );
    return content === null ? undefined : { path, name, content };
  } catch (error) {
    if (error instanceof PnpmWorkspaceParseError) {
      throw errorInitInvalidPnpmWorkspace({ path: name, cause: error.message });
    }
    throw error;
  }
}

export function writePnpmSettings(
  { path, name, content }: PnpmSettingsWrite,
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
    summary: `Set allowBuilds.esbuild to false in ${name}. pnpm 11 and later fail an install until each package's build script is allowed or skipped. The prisma package brings esbuild, which works without its script; set the line to true if the project needs it to run.`,
  };
}
