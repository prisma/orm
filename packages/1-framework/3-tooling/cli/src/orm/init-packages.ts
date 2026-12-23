import {
  chmodSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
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

/** A line `writeDependencyLines` wrote, or found already written, in one field. */
export interface WrittenLine {
  readonly name: string;
  readonly field: string;
  readonly line: string;
}

export interface DependencyLinesWritten {
  /** Whether the file changed. */
  readonly changed: boolean;
  /** Every field each line is in after the write. */
  readonly written: readonly WrittenLine[];
}

/**
 * Writes each line into the project's `package.json`, in every dependency field that already lists
 * the package, else `devDependencies` for a name in `devNames` and `dependencies` for the rest. A
 * `peerDependencies` line is a range the package accepts, not the one installed, so it is left
 * alone. Keeps the file's indentation, line endings and final newline.
 */
export function writeDependencyLines(
  cwd: string,
  lines: ReadonlyMap<string, string>,
  devNames: ReadonlySet<string>,
): DependencyLinesWritten {
  const path = join(cwd, 'package.json');
  const text = readFileSync(path, 'utf-8');
  const manifest: Record<string, unknown> = JSON.parse(text);
  let changed = false;
  const written: WrittenLine[] = [];
  for (const [name, line] of lines) {
    const listing = DEPENDENCY_FIELDS.filter(
      (field) => sectionOf(manifest, field)[name] !== undefined,
    );
    const fields =
      listing.length > 0 ? listing : [devNames.has(name) ? 'devDependencies' : 'dependencies'];
    for (const field of fields) {
      written.push({ name, field, line });
      const section = sectionOf(manifest, field);
      if (section[name] === line) continue;
      manifest[field] = { ...section, [name]: line };
      changed = true;
    }
  }
  if (changed) {
    const indent = /^([ \t]+)"/m.exec(text)?.[1] ?? 2;
    const newline = text.includes('\r\n') ? '\r\n' : '\n';
    const body = JSON.stringify(manifest, null, indent).replaceAll('\n', newline);
    replaceFile(path, `${body}${/\r?\n$/.test(text) ? newline : ''}`);
  }
  return { changed, written };
}

function sectionOf(manifest: Record<string, unknown>, field: string): Record<string, unknown> {
  const section = manifest[field];
  return typeof section === 'object' && section !== null && !Array.isArray(section)
    ? { ...section }
    : {};
}

/**
 * Writes `content` to a temporary file beside the file `path` names, then renames it over that file,
 * so a failed write leaves the original whole. A symlink at `path` stays a link: the file it points
 * to is replaced. The file keeps its mode. The temporary file is removed when the write fails.
 */
export function replaceFile(path: string, content: string): void {
  const target = realpathSync(path);
  const temporary = `${target}.${process.pid}.tmp`;
  const mode = statSync(target).mode & 0o7777;
  try {
    writeFileSync(temporary, content, { mode });
    chmodSync(temporary, mode);
    renameSync(temporary, target);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

/**
 * Whether the project's `package.json` still holds every line in every field `writeDependencyLines`
 * wrote it into; `false` when one is changed or gone, or the file cannot be read.
 */
export function linesStillWritten(cwd: string, written: readonly WrittenLine[]): boolean {
  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf-8'));
  } catch {
    return false;
  }
  return written.every(({ name, field, line }) => sectionOf(manifest, field)[name] === line);
}
