import { exactVersionOf, requirementAdmits } from '../../orm/init-version-lines';
import { detectPnpmCatalogOverrides, type PnpmCatalogOverride } from './detect-pnpm-catalog';

function formatCatalogWarning(
  workspaceFile: string,
  entries: readonly PnpmCatalogOverride[],
): string {
  const list = entries.map((entry) => `  • ${entry.name}: ${entry.version}`).join('\n');
  return [
    'pnpm workspace catalog overrides detected — pnpm installs these packages through the catalog, at the version its range resolves to, which may differ from the one init asked for:',
    list,
    `Catalog source: ${workspaceFile}`,
    'To use the versions init asks for, replace each `catalog:` reference pnpm saved in package.json with the version init asked for, or set catalogMode to manual and add those packages again at their versions, then run `pnpm install`. Changing catalogMode alone leaves the saved references in place.',
  ].join('\n');
}

/**
 * Honour-and-warn: says which of the packages `init` asks pnpm to add will come from the surrounding
 * workspace's catalog instead. Under `catalogMode: prefer` or `strict`, `pnpm add` saves a package
 * the catalog lists as `catalog:`, and so installs the catalog's range, when that range admits the
 * version asked for. When init asks for no exact version, or the range is one the matcher cannot
 * judge, it cannot tell, so it warns. Under `manual`, pnpm's default, it
 * installs what it was asked for. `packages` are what init passes to the package manager, a name
 * with or without `@<version>`, matched against the catalog by name. Empty when there is no
 * workspace above the project or no package would come from its catalog.
 */
export function buildCatalogWarnings(
  baseDir: string,
  packages: readonly string[],
): readonly string[] {
  const asked = new Map(packages.map((specifier) => [nameOf(specifier), versionOf(specifier)]));
  const result = detectPnpmCatalogOverrides(baseDir, [...asked.keys()]);
  if (result === null || (result.catalogMode !== 'prefer' && result.catalogMode !== 'strict')) {
    return [];
  }
  const fromCatalog = result.entries.filter((entry) => {
    const requested = asked.get(entry.name);
    const version = requested === undefined ? undefined : exactVersionOf(requested);
    return version === undefined || requirementAdmits(entry.version, version) !== false;
  });
  return fromCatalog.length === 0 ? [] : [formatCatalogWarning(result.workspaceFile, fromCatalog)];
}

function nameOf(specifier: string): string {
  const at = specifier.indexOf('@', 1);
  return at === -1 ? specifier : specifier.slice(0, at);
}

function versionOf(specifier: string): string | undefined {
  const at = specifier.indexOf('@', 1);
  return at === -1 ? undefined : specifier.slice(at + 1);
}
