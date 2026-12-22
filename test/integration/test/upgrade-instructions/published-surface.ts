import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'pathe';

/**
 * What the published packages exported when 8.0.0-rc.26 shipped the `contract-signature-names`, `facade-paths-an-application-uses` and `platform-paths-an-extension-uses` scripts. Those scripts are frozen, so their tests compare them with this snapshot, not with the current build.
 *
 * For each package: its `exports` keys, and the lines of its `api.txt` that name an export, cut after the name. `memberNames` holds every property and method name `api.txt` listed. `signatureRenames` holds each old name the `api-breaks.json` records of the contract signature rename named, with its new name.
 */
interface PublishedSurface {
  readonly signatureRenames: Readonly<Record<string, string>>;
  readonly memberNames: readonly string[];
  readonly packages: Readonly<
    Record<string, { readonly exports: readonly string[]; readonly api: readonly string[] }>
  >;
}

const surface: PublishedSurface = JSON.parse(
  readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), 'published-surface.8.0.0-rc.26.json'),
    'utf8',
  ),
);

export const signatureRenames = surface.signatureRenames;
export const memberNames: ReadonlySet<string> = new Set(surface.memberNames);
export const publishedPackageNames = Object.keys(surface.packages);

function publishedPackage(packageName: string) {
  const found = surface.packages[packageName];
  if (found === undefined) throw new Error(`${packageName} is not a package 8.0.0-rc.26 published`);
  return found;
}

/** The `exports` keys of `packageName`, such as `.` and `./runtime`. Throws for a package the snapshot does not hold. */
export function exportKeys(packageName: string): readonly string[] {
  return publishedPackage(packageName).exports;
}

/** The `api.txt` lines of `packageName` that name an export. Throws for a package the snapshot does not hold. */
export function apiLines(packageName: string): readonly string[] {
  return publishedPackage(packageName).api;
}
