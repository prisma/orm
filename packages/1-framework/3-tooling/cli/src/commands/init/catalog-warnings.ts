import { detectPnpmCatalogOverrides, type PnpmCatalogOverride } from './detect-pnpm-catalog';

function formatCatalogWarning(
  workspaceFile: string,
  entries: readonly PnpmCatalogOverride[],
): string {
  const list = entries.map((entry) => `  • ${entry.name}: ${entry.version}`).join('\n');
  return [
    'pnpm workspace catalog overrides detected — where the catalog applies, pnpm installs these versions instead of the ones init asked for:',
    list,
    `Catalog source: ${workspaceFile}`,
    'To use the versions init asks for, remove or update the catalog entry, then re-run `pnpm install`.',
  ].join('\n');
}

/**
 * Honour-and-warn: when the surrounding pnpm workspace pins one of the
 * packages `init` installs through its catalog, say so — the catalog version,
 * not the one init asked for, is what ends up in the project. `packages` are what init passes to
 * the package manager, a name with or without `@<version>`, and the catalog is matched by name. Empty when there
 * is no workspace above the project or its catalog names none of them.
 */
export function buildCatalogWarnings(
  baseDir: string,
  packages: readonly string[],
): readonly string[] {
  const result = detectPnpmCatalogOverrides(baseDir, packages.map(nameOf));
  if (result === null || result.entries.length === 0) {
    return [];
  }
  return [formatCatalogWarning(result.workspaceFile, result.entries)];
}

function nameOf(specifier: string): string {
  const at = specifier.indexOf('@', 1);
  return at === -1 ? specifier : specifier.slice(0, at);
}
