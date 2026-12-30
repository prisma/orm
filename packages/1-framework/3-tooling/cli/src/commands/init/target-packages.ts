/**
 * A target package Prisma vouches for: its names, and the facts `init` needs before the package is
 * installed. Listing a package gives it a short name for `--target`, a line in the picker, the
 * mapping from an earlier Prisma's `datasource` provider, and the drivers installed with it.
 * Everything else `init` writes comes from the package's own init contribution.
 */
export interface KnownTargetPackage {
  readonly shortName: string;
  readonly aliases: readonly string[];
  readonly packageName: string;
  /**
   * The package's name inside this repository. Workspace builds name their modules with it, and
   * older versions of `init` installed the package under it.
   */
  readonly workspacePackageName: string;
  /** Shown before the package is installed, so it cannot come from the package. */
  readonly label: string;
  /** The `datasource` provider of a schema the package reads, and the last Prisma version that wrote one. */
  readonly provider: { readonly name: string; readonly writtenBy: 6 | 7 };
  /**
   * The driver packages installed with the target package, which it declares as required peers,
   * each at the range the package declares. Without a range the package manager installs the
   * driver's `latest`, which can be a major version the package does not accept.
   * A package manager with strict peer checks refuses the package without them, and the printed
   * Prisma 6 setup installs them before `init` has installed anything. The package's other
   * required peers, such as the driver's type package, are not installed yet.
   */
  readonly driverRanges: Readonly<Record<string, string>>;
}

export const KNOWN_TARGET_PACKAGES = [
  {
    // biome-ignore lint/plugin/no-family-vocabulary: an entry of the list of known target packages, which holds names and driver ranges
    shortName: 'postgres',
    // biome-ignore lint/plugin/no-family-vocabulary: an entry of the list of known target packages, which holds names and driver ranges
    aliases: ['postgresql'],
    // biome-ignore lint/plugin/no-family-vocabulary: an entry of the list of known target packages, which holds names and driver ranges
    packageName: '@prisma/orm-postgres',
    // biome-ignore lint/plugin/no-family-vocabulary: an entry of the list of known target packages, which holds names and driver ranges
    workspacePackageName: '@internal/postgres',
    // biome-ignore lint/plugin/no-family-vocabulary: an entry of the list of known target packages, which holds names and driver ranges
    label: 'PostgreSQL',
    // biome-ignore lint/plugin/no-family-vocabulary: an entry of the list of known target packages, which holds names and driver ranges
    provider: { name: 'postgresql', writtenBy: 7 },
    driverRanges: { pg: '^8.22.0' },
  },
  {
    // biome-ignore lint/plugin/no-family-vocabulary: an entry of the list of known target packages, which holds names and driver ranges
    shortName: 'mongodb',
    // biome-ignore lint/plugin/no-family-vocabulary: an entry of the list of known target packages, which holds names and driver ranges
    aliases: ['mongo'],
    // biome-ignore lint/plugin/no-family-vocabulary: an entry of the list of known target packages, which holds names and driver ranges
    packageName: '@prisma/orm-mongo',
    // biome-ignore lint/plugin/no-family-vocabulary: an entry of the list of known target packages, which holds names and driver ranges
    workspacePackageName: '@internal/mongo',
    // biome-ignore lint/plugin/no-family-vocabulary: an entry of the list of known target packages, which holds names and driver ranges
    label: 'MongoDB',
    // biome-ignore lint/plugin/no-family-vocabulary: an entry of the list of known target packages, which holds names and driver ranges
    provider: { name: 'mongodb', writtenBy: 6 },
    // biome-ignore lint/plugin/no-family-vocabulary: an entry of the list of known target packages, which holds names and driver ranges
    driverRanges: { mongodb: '^7.0.0' },
  },
] as const satisfies readonly KnownTargetPackage[];

export type TargetShortName = (typeof KNOWN_TARGET_PACKAGES)[number]['shortName'];

export type KnownTarget = KnownTargetPackage & { readonly shortName: TargetShortName };

export const TARGET_SHORT_NAMES: readonly TargetShortName[] = KNOWN_TARGET_PACKAGES.map(
  (entry) => entry.shortName,
);

/** The flag's placeholder word; the usage line puts it in angle brackets itself. */
export const TARGET_FLAG_PLACEHOLDER = 'package';

/** Stands for a target package's name wherever `init` shows what `--target` takes. */
export const PACKAGE_NAME_PLACEHOLDER = `<${TARGET_FLAG_PLACEHOLDER}>`;

/** What init requires in the `keywords` of a target package's `package.json` before it installs or uses one. */
export const PRISMA_ORM_PACKAGE_KEYWORD = 'prisma-orm-extension';

/**
 * The entry `--target` names by its short name or an alias, in any case, or by its package name
 * exactly.
 */
export function findTargetByName(value: string): KnownTarget | undefined {
  const name = value.toLowerCase();
  return KNOWN_TARGET_PACKAGES.find(
    (entry) =>
      entry.shortName === name ||
      entry.aliases.some((alias) => alias === name) ||
      entry.packageName === value,
  );
}

/**
 * The target package `init` installs, listed or not. Both run the same code, except that `init`
 * checks the keyword of an unlisted package first.
 */
export interface TargetPackage {
  readonly packageName: string;
  /** The list entry of a listed package. */
  readonly listed: KnownTarget | undefined;
}

export function listedTargetPackage(entry: KnownTarget): TargetPackage {
  return { packageName: entry.packageName, listed: entry };
}

export function unlistedTargetPackage(packageName: string): TargetPackage {
  return { packageName, listed: undefined };
}

/** What `--json` reports as `target`: the short name of a listed package, otherwise the package name. */
export function reportedTargetName(target: TargetPackage): string {
  return target.listed?.shortName ?? target.packageName;
}

/**
 * The drivers installed with the package, before its contribution is loaded, with their ranges. Only
 * the list knows them before the install, so an unlisted package has none, and its contribution's
 * `peerPackages` go into the later install.
 */
export function firstInstallDrivers(target: TargetPackage): Readonly<Record<string, string>> {
  return target.listed?.driverRanges ?? {};
}

/**
 * The driver as `init` asks the package manager for it: at the range in `facadePeers`, the required
 * peers of the facade on disk, otherwise at the list's. A driver neither names has no range.
 */
export function driverSpecifier(
  target: TargetPackage,
  driver: string,
  facadePeers: ReadonlyMap<string, string> = new Map(),
): string {
  const listRanges = new Map(Object.entries(firstInstallDrivers(target)));
  const range = facadePeers.get(driver) ?? listRanges.get(driver);
  return range === undefined ? driver : `${driver}@${range}`;
}

/**
 * The entry a `datasource` provider names, matched exactly: the provider itself, or the short
 * name or an alias.
 */
export function findTargetByProvider(provider: string): KnownTarget | undefined {
  return KNOWN_TARGET_PACKAGES.find(
    (entry) =>
      entry.provider.name === provider ||
      entry.shortName === provider ||
      entry.aliases.some((alias) => alias === provider),
  );
}

/** The entry whose provider only Prisma 6 and earlier wrote; such a schema is a Prisma 6 schema. */
export function findPrisma6OnlyTarget(provider: string | undefined): KnownTarget | undefined {
  return KNOWN_TARGET_PACKAGES.find(
    (entry) => entry.provider.writtenBy === 6 && entry.provider.name === provider,
  );
}
