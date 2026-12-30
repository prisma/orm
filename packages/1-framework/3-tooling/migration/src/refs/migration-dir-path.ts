import { isAbsolute, relative, resolve } from 'pathe';

/** What a path to a migration directory is resolved against: where the command ran, and the space's migrations directory it must be directly inside. */
export interface MigrationDirResolution {
  readonly cwd: string;
  readonly spaceMigrationsDir: string;
}

export type MigrationDirAtPath =
  | { readonly kind: 'inside'; readonly dirName: string; readonly resolvedPath: string }
  | { readonly kind: 'outside'; readonly resolvedPath: string };

export function looksLikePath(input: string): boolean {
  return input.includes('/') || input.includes('\\');
}

export function migrationDirAtPath(
  path: string,
  resolution: MigrationDirResolution,
): MigrationDirAtPath {
  const resolvedPath = resolve(resolution.cwd, path);
  const dirName = relative(resolution.spaceMigrationsDir, resolvedPath);
  const isChild =
    !['', '.', '..'].includes(dirName) && !isAbsolute(dirName) && !looksLikePath(dirName);
  return isChild ? { kind: 'inside', dirName, resolvedPath } : { kind: 'outside', resolvedPath };
}
