import { existsSync, readFileSync } from 'node:fs';
import { ifDefined } from '@internal/utils/defined';
import type { PackageOperations } from '@prisma/cli-engine';
import { CliStructuredError } from '@prisma/cli-engine/protocol';
import { type } from 'arktype';
import { join, relative } from 'pathe';
import {
  formatAddArgs,
  formatInstallCommand,
  formatRemoveCommand,
  type PackageManager,
} from '../commands/init/detect-package-manager';
import {
  errorInitContributionUnavailable,
  errorInitInvalidManifest,
  errorInitRequiredPeersAtAnotherVersion,
  errorInitRequiredPeersNotInstalled,
  errorInitTargetPackageNotInstalled,
  errorInitTargetPackageNotVerified,
  errorInitTargetPackageReleaseNotFound,
  type InstallReason,
  type PackagesAdded,
  packagesAddedAction,
  type RefusedPeerCase,
} from '../commands/init/errors';
import type { InitContribution } from '../commands/init/init-contribution';
import {
  firstInstallDrivers,
  PRISMA_ORM_PACKAGE_KEYWORD,
  type TargetPackage,
} from '../commands/init/target-packages';
import { chooseAction } from '../utils/next-actions';
import { installProjectDependencies, PROVIDED_BY_CLI } from './init-packages';
import {
  installedManifests,
  type RequiredPeer,
  type RequiredPeers,
  requiredPeerSpecifier,
  requirementSpecifier,
  resolveRequiredPeers,
} from './init-required-peers';
import { exactVersionOf, requirementAdmits } from './init-version-lines';
import { catalogWarnings, type InitWarning } from './init-warnings';
import { normalizeError } from './normalize-error';
import { keywordsOf } from './package-manifest';
import { type ImportFromProject, installedManifest } from './project-modules';
import type {
  LookUpRegistryKeywords,
  LookUpReleaseVersion,
  RegistryLookup,
} from './registry-keywords';

const InitContributionSchema = type({
  label: 'string',
  configModule: /\S/,
  peerPackages: 'string[]',
  authoringModes: type("'psl'|'typescript'").array().atLeastLength(1),
  starterContract: 'Function',
  contractSample: 'Function',
  databaseFile: 'Function',
  envExample: 'Function',
  quickReference: 'Function',
  'readme?': 'Function',
  'serverRequirement?': { minVersion: 'string', checkCommand: 'string' },
  'probe?': 'Function',
  'prisma7QuickReference?': 'Function',
  'contractEntry?': 'Function',
});

/**
 * Checks the members' presence and the data members' shapes. The functions' signatures cannot be
 * checked at run time; the package's own `satisfies InitContribution` checks them when it builds.
 */
export function isInitContribution(value: unknown): value is InitContribution {
  return !(InitContributionSchema(value) instanceof type.errors);
}

function contributionProblems(value: unknown): string {
  const checked = InitContributionSchema(value);
  return checked instanceof type.errors ? checked.summary : 'its shape is wrong';
}

function causeMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/**
 * Adds the instruction to undo what init installed to an error raised after the install, such as
 * the engine's own consent or cancellation errors, which init cannot word itself. An error with
 * no structured code becomes `CLI.UNEXPECTED`, as it would at the handler boundary.
 */
export function withPackagesAddedAction(
  error: unknown,
  added: PackagesAdded,
  reason: InstallReason,
): CliStructuredError {
  const engineError = normalizeError(error);
  return new CliStructuredError(engineError.code, engineError.message, {
    severity: engineError.severity,
    nextActions: [...engineError.nextActions, chooseAction(packagesAddedAction(added, reason))],
    diagnostics: engineError.diagnostics,
    meta: { ...engineError.meta, packagesAdded: added.packages },
    ...ifDefined('why', engineError.why),
    ...ifDefined('where', engineError.where),
    ...ifDefined('docsUrl', engineError.docsUrl),
    cause: error,
  });
}

export function installCommand(
  packageManager: PackageManager,
  packages: readonly string[],
): string {
  return [packageManager, ...formatAddArgs([...packages])].join(' ');
}

/** The facade and the contribution it exports, with what installing it changed. */
export interface PreparedTargetPackage {
  readonly contribution: InitContribution;
  readonly requiredPeers: RequiredPeers;
  /** Whether init added the facade, so its line is init's to write; a facade the project listed keeps its own. */
  readonly facadeAdded: boolean;
  /** Whether `package.json` listed `dependencies` before init installed anything, which marks an existing app. */
  readonly existingProject: boolean;
  /** Every package the step installed or found in place, so the install phase skips them. */
  readonly installed: readonly string[];
  /** The installed packages the project did not declare before; `undefined` when there are none. */
  readonly added: PackagesAdded | undefined;
  readonly warnings: readonly InitWarning[];
}

/** Installs the facade with `dotenv` and the drivers the list names, then loads its init contribution. */
export type PrepareTargetPackage = (target: TargetPackage) => Promise<PreparedTargetPackage>;

/**
 * The facade was installed, then could not be used. The caller adds the instruction to
 * undo the install, because only it knows why it installed the package.
 */
export class TargetPackageRefusedAfterInstall extends Error {
  constructor(
    override readonly cause: unknown,
    readonly added: PackagesAdded,
  ) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.name = 'TargetPackageRefusedAfterInstall';
  }
}

/** The install of the facade failed; nothing else has happened yet. */
export class TargetPackageInstallFailed extends Error {
  constructor(readonly failure: CliStructuredError) {
    super(failure.message);
    this.name = 'TargetPackageInstallFailed';
  }
}

/**
 * Installs the facade with `dotenv`, the package every init installs, and the driver
 * packages its list entry names, leaving out those the project already declares, then loads the
 * package's init contribution from the project. A package in no list must first list the Prisma 8
 * keyword. Under `--skip-install` the package must already be installed. Each refusal happens
 * before any file is written.
 */
export function createTargetPackagePreparation(ctx: {
  readonly cwd: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly packages: PackageOperations;
  readonly packageManager: PackageManager;
  readonly install: boolean;
  readonly importFromProject: ImportFromProject;
  readonly lookUpRegistryKeywords: LookUpRegistryKeywords;
  readonly lookUpReleaseVersion: LookUpReleaseVersion;
  /** The version of the `@prisma/orm-toolchain` running init, whose release the facade is installed from; `undefined` outside a published toolchain. */
  readonly toolchainVersion: string | undefined;
  readonly signal: AbortSignal;
}): PrepareTargetPackage {
  return async (target) => {
    const { packageName } = target;
    const drivers = firstInstallDrivers(target);
    rejectUnparseableManifest(ctx.cwd);
    const declaredBefore = declaredPackages(ctx.cwd);
    const existingProject = declaredPackages(ctx.cwd, ['dependencies']).size > 0;
    const manifestPath = installedManifest(ctx.cwd, packageName);
    // Asking again for a package the project declares rewrites its declared range, which a
    // refusal later would leave behind; the later install puts those in place instead. The
    // facade is left out only when it is also on disk, since init loads it now.
    const targetInPlace = manifestPath !== undefined && declaredBefore.has(packageName);
    const installsTarget = ctx.install && !targetInPlace;
    const facade = installsTarget ? await facadeFromRelease(ctx, target) : undefined;
    if (target.listed === undefined) {
      await checkTargetPackageKeyword(ctx, packageName, {
        manifestPath,
        installsTarget,
        version: facade?.version ?? 'latest',
      });
    }
    const warnings: InitWarning[] = facade?.warning === undefined ? [] : [facade.warning];
    let installed: readonly string[] = [];
    let added: PackagesAdded | undefined;
    let ranCommand: string | undefined;

    if (ctx.install) {
      const deps = [
        ...(facade === undefined ? [] : [facade.specifier]),
        ...['dotenv', ...drivers].filter((dep) => !declaredBefore.has(dep)),
      ];
      const installFailure = await installProjectDependencies({
        packages: ctx.packages,
        cwd: ctx.cwd,
        deps,
        devDeps: [],
      });
      if (installFailure !== undefined) {
        throw new TargetPackageInstallFailed(installFailure);
      }
      if (ctx.packageManager === 'pnpm') {
        warnings.push(...catalogWarnings(ctx.cwd, deps));
      }
      // A facade already in place counts as installed, so the later install leaves it
      // alone too and the project keeps the version it has.
      installed = installsTarget ? deps : [packageName, ...deps];
      ranCommand = deps.length === 0 ? undefined : installCommand(ctx.packageManager, deps);
    }

    const manifests = installedManifests(ctx.cwd, packageName);
    const requiredPeers = await resolveRequiredPeers({
      packageName,
      read: manifests.read,
      installedVersion: manifests.installedVersion,
      facadeLine: declaredBefore.has(packageName) ? 'keep' : installsTarget ? 'write' : 'report',
      providedByCli: PROVIDED_BY_CLI,
      declared: () => declaredPackages(ctx.cwd),
      install: ctx.install
        ? (specifiers) =>
            installProjectDependencies({
              packages: ctx.packages,
              cwd: ctx.cwd,
              deps: specifiers,
              devDeps: [],
            })
        : undefined,
    });
    if (requiredPeers instanceof CliStructuredError) {
      const addedBeforeFailure = manifestChanges(
        ctx.packageManager,
        declaredBefore,
        declaredPackages(ctx.cwd),
      );
      throw addedBeforeFailure === undefined
        ? new TargetPackageInstallFailed(requiredPeers)
        : new TargetPackageRefusedAfterInstall(requiredPeers, addedBeforeFailure);
    }
    warnings.push(...requiredPeers.warnings);
    if (ctx.install) {
      installed = [
        ...new Set([
          ...installed,
          requiredPeers.facade,
          ...requiredPeers.packages.flatMap((peer) => [peer.name, requiredPeerSpecifier(peer)]),
        ]),
      ];
      added = manifestChanges(ctx.packageManager, declaredBefore, declaredPackages(ctx.cwd));
    }

    const missing = requiredPeers.packages.filter(
      (peer) => manifests.installedVersion(peer.name) === undefined,
    );
    if (!ctx.install && missing.length > 0) {
      const declared = declaredPackages(ctx.cwd);
      const toAdd = missing.filter((peer) => !declared.has(peer.name));
      throw errorInitRequiredPeersNotInstalled({
        packageName,
        missing: missing.map((peer) => peer.name),
        installCommand:
          toAdd.length === 0
            ? undefined
            : installCommand(ctx.packageManager, toAdd.map(requirementSpecifier)),
        listedMissing: missing.filter((peer) => declared.has(peer.name)).map((peer) => peer.name),
        restoreCommand: formatInstallCommand(ctx.packageManager),
      });
    }
    if (!ctx.install) {
      refuseRequiredPeersAtAnotherVersion(ctx, packageName, requiredPeers.packages, (name) =>
        manifests.installedVersion(name),
      );
    }

    try {
      const contribution = await loadContribution(ctx, target, ranCommand, missing);
      return {
        contribution,
        requiredPeers,
        facadeAdded: installsTarget && !declaredBefore.has(packageName),
        existingProject,
        installed,
        added,
        warnings,
      };
    } catch (error) {
      throw added === undefined ? error : new TargetPackageRefusedAfterInstall(error, added);
    }
  };
}

/**
 * Under `--skip-install`, a required peer installed at a version its requirement does not admit
 * cannot be corrected, and its own peers stay unknown, so init stops before it writes anything.
 */
function refuseRequiredPeersAtAnotherVersion(
  ctx: { readonly cwd: string; readonly packageManager: PackageManager },
  packageName: string,
  peers: readonly RequiredPeer[],
  installedVersion: (name: string) => string | undefined,
): void {
  const declared = declaredPackages(ctx.cwd);
  const wrong = peers.flatMap((peer) => {
    const found = installedVersion(peer.name);
    const required = exactVersionOf(peer.requirement) ?? peer.requirement;
    const checked =
      exactVersionOf(peer.requirement) !== undefined || peer.name.startsWith('@prisma/orm-');
    return found === undefined || !checked || requirementAdmits(peer.requirement, found) !== false
      ? []
      : [{ peer, found, required }];
  });
  if (wrong.length === 0) return;
  throw errorInitRequiredPeersAtAnotherVersion({
    packageName,
    packages: wrong.map(({ peer, found, required }) => {
      const line = declared.get(peer.name);
      const fix = refusedPeerCase(peer, line, found);
      return {
        name: peer.name,
        found,
        required,
        listed: fix.case === 'add' || fix.case === 'install' ? undefined : line,
        fix,
      };
    }),
    listedAtRequired: wrong
      .filter(({ peer }) => peer.outcome === 'already-listed')
      .map(({ peer }) => peer.name),
    packageManager: ctx.packageManager,
  });
}

function refusedPeerCase(
  peer: RequiredPeer,
  line: string | undefined,
  found: string,
): RefusedPeerCase {
  if (line === undefined) return { case: 'add', specifier: requirementSpecifier(peer) };
  const admits = requirementAdmits(line, found);
  if (peer.outcome === 'already-listed' && admits === false) return { case: 'install' };
  if (exactVersionOf(line) !== undefined) return { case: 'change-exact' };
  if (admits === undefined && POINTS_ELSEWHERE.test(line.trim())) return { case: 'resolve' };
  return { case: 'change-range', specifier: requirementSpecifier(peer) };
}

/** A line whose version is set somewhere else: a catalog, a workspace package, a path or an alias. */
const POINTS_ELSEWHERE = /^(?:catalog|workspace|link|file|portal|npm):/;

/**
 * Installing a package runs its install scripts, so a name that is not meant for Prisma 8, such as
 * a mistyped short name, is refused before anything is installed. The copy checked is the one init
 * will use: the installed one when init will not install the package, otherwise the registry's.
 * Under `--skip-install` a package that is not installed is left to the "not installed" refusal.
 */
async function checkTargetPackageKeyword(
  ctx: {
    readonly cwd: string;
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly packageManager: PackageManager;
    readonly install: boolean;
    readonly lookUpRegistryKeywords: LookUpRegistryKeywords;
    readonly signal: AbortSignal;
  },
  packageName: string,
  copy: {
    /** The installed `package.json`, when the project has the package on disk. */
    readonly manifestPath: string | undefined;
    /** Whether init's first install installs the package, so the registry's copy is the one used. */
    readonly installsTarget: boolean;
    /** The version of the registry's copy init installs: a version, or `latest`. */
    readonly version: string;
  },
): Promise<void> {
  const { manifestPath } = copy;
  if (!ctx.install && manifestPath === undefined) {
    return;
  }
  const lookup: KeywordLookup =
    manifestPath === undefined || copy.installsTarget
      ? await ctx.lookUpRegistryKeywords(packageName, {
          env: ctx.env,
          signal: ctx.signal,
          spec: copy.version,
        })
      : installedKeywords(ctx.cwd, manifestPath);
  const refusal = {
    packageName,
    installCommand: installCommand(ctx.packageManager, [packageName]),
    updateCommand: installCommand(ctx.packageManager, [`${packageName}@latest`]),
    version: copy.version,
  };
  switch (lookup.kind) {
    case 'read':
      if (!lookup.keywords.includes(PRISMA_ORM_PACKAGE_KEYWORD)) {
        throw errorInitTargetPackageNotVerified({
          ...refusal,
          reason: 'keyword-missing',
          registry: lookup.registry,
        });
      }
      return;
    case 'not-found':
      throw errorInitTargetPackageNotVerified({
        ...refusal,
        reason: 'not-found',
        registry: lookup.registry,
      });
    case 'lookup-failed':
      throw errorInitTargetPackageNotVerified({
        ...refusal,
        reason: 'lookup-failed',
        registry: lookup.registry,
        cause: lookup.cause,
      });
  }
}

/** A registry lookup, or the read of the installed copy, which has no registry. */
type KeywordLookup =
  | RegistryLookup
  | { readonly kind: 'read'; readonly registry: undefined; readonly keywords: readonly string[] }
  | { readonly kind: 'lookup-failed'; readonly registry: undefined; readonly cause: string };

function installedKeywords(cwd: string, manifestPath: string): KeywordLookup {
  try {
    return {
      kind: 'read',
      registry: undefined,
      keywords: keywordsOf(JSON.parse(readFileSync(manifestPath, 'utf-8'))),
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return {
      kind: 'lookup-failed',
      registry: undefined,
      cause: `${relative(cwd, manifestPath)} cannot be read as JSON: ${reason}`,
    };
  }
}

async function loadContribution(
  ctx: {
    readonly cwd: string;
    readonly packageManager: PackageManager;
    readonly install: boolean;
    readonly importFromProject: ImportFromProject;
  },
  target: TargetPackage,
  /** The install command init ran and that exited successfully; `undefined` under `--skip-install`. */
  ranCommand: string | undefined,
  /** Required peers of the facade that are not installed, which a failed load names. */
  missing: readonly RequiredPeer[],
): Promise<InitContribution> {
  const { packageName } = target;
  const unlisted = target.listed === undefined;
  const entrypoint = await ctx.importFromProject(ctx.cwd, `${packageName}/init`);
  switch (entrypoint.kind) {
    case 'not-installed':
      throw errorInitTargetPackageNotInstalled({
        packageName,
        installCommand: installCommand(ctx.packageManager, [
          packageName,
          ...firstInstallDrivers(target),
        ]),
        ranCommand,
        unlisted,
        packageManager: ctx.packageManager,
      });
    case 'not-exported':
      throw errorInitContributionUnavailable({
        packageName,
        reason: 'no-entrypoint',
        detail: undefined,
        unlisted,
        missingPeers: [],
        missingPeersCommand: undefined,
      });
    case 'unloadable':
      throw errorInitContributionUnavailable({
        packageName,
        reason: 'unloadable',
        detail: causeMessage(entrypoint.cause),
        unlisted,
        missingPeers: missing.map((peer) => peer.name),
        missingPeersCommand:
          missing.length === 0
            ? undefined
            : installCommand(ctx.packageManager, missing.map(requirementSpecifier)),
      });
    case 'loaded':
      break;
  }
  const contribution = entrypoint.module['default'];
  if (!isInitContribution(contribution)) {
    throw errorInitContributionUnavailable({
      packageName,
      reason: 'invalid-shape',
      detail: contributionProblems(contribution),
      unlisted,
      missingPeers: [],
      missingPeersCommand: undefined,
    });
  }
  return contribution;
}

/**
 * The package manager and the module resolver both read `package.json`, so a malformed one is
 * reported as what it is before either runs.
 */
function rejectUnparseableManifest(cwd: string): void {
  const manifestPath = join(cwd, 'package.json');
  if (!existsSync(manifestPath)) {
    return;
  }
  try {
    JSON.parse(readFileSync(manifestPath, 'utf-8'));
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw errorInitInvalidManifest({ path: 'package.json', cause: error.message });
    }
    throw error;
  }
}

/**
 * What the install changed in `package.json`, read from the file, since a package manager can
 * exit successfully and declare nothing; `undefined` when it changed nothing.
 */
function manifestChanges(
  packageManager: PackageManager,
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
): PackagesAdded | undefined {
  const packages = [...after.keys()].filter((name) => !before.has(name));
  const rewritten = [...before].flatMap(([name, range]) => {
    const now = after.get(name);
    return now !== undefined && now !== range ? [{ name, before: range }] : [];
  });
  if (packages.length === 0 && rewritten.length === 0) {
    return undefined;
  }
  return {
    packages,
    removeCommand: formatRemoveCommand(packageManager, packages),
    rewritten,
  };
}

/**
 * Every package the project's `package.json` declares in `fields`, by default any dependency field,
 * with its range. A later field wins: an installed line over a peer range, and, as npm reads it,
 * `optionalDependencies` over `dependencies`.
 */
export function declaredPackages(
  cwd: string,
  fields: readonly string[] = [
    'peerDependencies',
    'devDependencies',
    'dependencies',
    'optionalDependencies',
  ],
): ReadonlyMap<string, string> {
  let manifest: unknown;
  try {
    manifest = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf-8'));
  } catch {
    return new Map();
  }
  if (!isRecord(manifest)) {
    return new Map();
  }
  const entries = fields.flatMap((field) => {
    const section = manifest[field];
    return isRecord(section)
      ? Object.entries(section).map(([name, range]) => [name, String(range)] as const)
      : [];
  });
  return new Map(entries);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Init could not tell which version of `packageName` belongs to the running toolchain's release. */
export function releaseUnreadWarning(
  packageName: string,
  consequence: string,
  why: string,
): InitWarning {
  return {
    code: 'CLI.INIT_TARGET_PACKAGE_RELEASE_UNREAD',
    summary: `init could not tell which version of ${packageName} belongs to the release of the prisma that is running, ${consequence}: ${why}. If that version belongs to another release, the project gets a second copy of @prisma/orm-toolchain; then install the version of ${packageName} whose peer dependency on @prisma/orm-toolchain accepts the one prisma uses.`,
  };
}

/**
 * The facade at its version from the running toolchain's release, so the toolchain it peers is the
 * one running; `latest` may name an older or newer release. A package that names no toolchain peer
 * is left to the package manager, as any package is. When the version cannot be read, init says so
 * and installs the package by name; when no version accepts the running toolchain, any version
 * would bring a second toolchain, so init stops before it installs anything.
 */
async function facadeFromRelease(
  ctx: {
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly lookUpReleaseVersion: LookUpReleaseVersion;
    readonly toolchainVersion: string | undefined;
    readonly signal: AbortSignal;
  },
  target: TargetPackage,
): Promise<{
  readonly specifier: string;
  readonly version: string | undefined;
  readonly warning: InitWarning | undefined;
}> {
  const { packageName } = target;
  const byName = (why: string) => ({
    specifier: packageName,
    version: undefined,
    warning: releaseUnreadWarning(
      packageName,
      'so it installed the version the package manager chose',
      why,
    ),
  });
  if (ctx.toolchainVersion === undefined) {
    return byName('init is not running from a published @prisma/orm-toolchain');
  }
  const release = await ctx.lookUpReleaseVersion(packageName, ctx.toolchainVersion, {
    env: ctx.env,
    signal: ctx.signal,
  });
  switch (release.kind) {
    case 'found':
      return {
        specifier: `${packageName}@${release.version}`,
        version: release.version,
        warning: undefined,
      };
    case 'none-admits':
      throw errorInitTargetPackageReleaseNotFound({
        packageName,
        toolchainVersion: ctx.toolchainVersion,
        registry: release.registry,
        newest: release.newest,
        unlisted: target.listed === undefined,
      });
    case 'no-toolchain-peer':
      return { specifier: packageName, version: undefined, warning: undefined };
    case 'unread':
      return byName(`the registry ${release.registry} could not be read (${release.cause})`);
  }
}
