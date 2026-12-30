import { ifDefined } from '@internal/utils/defined';
import { isInvariantError } from '@internal/utils/invariant-error';
import { flag } from '@prisma/cli-engine';
import type { CliStructuredError, NextAction } from '@prisma/cli-engine/protocol';
import { notOk, ok } from '@prisma/cli-engine/protocol';
import { quoteSpec } from '../commands/init/detect-package-manager';
import { errorInitProbeFailed } from '../commands/init/errors';
import { versionMajor } from '../commands/init/prisma7-detect';
import { type ProbeOutcome, probeServerVersion } from '../commands/init/probe-db';
import {
  driverSpecifier,
  KNOWN_TARGET_PACKAGES,
  TARGET_FLAG_PLACEHOLDER,
  TARGET_SHORT_NAMES,
  type TargetPackage,
} from '../commands/init/target-packages';
import { chooseAction } from '../utils/next-actions';
import { createRunRecord } from './db/run-record';
import { defineOrmCommand } from './define-command';
import { buildInitNextActions, initPresentations } from './init-blocks';
import { emitFailedError, installFailedError, NO_FILES_CHANGED } from './init-diagnostics';
import { emitScaffoldedContract } from './init-emit';
import {
  InitInstallFailedBeforeWriting,
  type ResolvedInitInputs,
  resolveInitInputs,
} from './init-inputs';
import {
  installProjectDependencies,
  linesStillWritten,
  PROVIDED_BY_CLI,
  writeDependencyLines,
} from './init-packages';
import {
  type BuildScriptSettingWrite,
  type LocateBuildScriptSetting,
  locateBuildScriptSetting,
  planBuildScriptSetting,
  writeBuildScriptSetting,
} from './init-pnpm-build-script';
import { createPrisma7SourceCheck } from './init-prisma7-check';
import {
  installedCliDependencies,
  installedCliVersion,
  installedFacadePeers,
  installedManifests,
  requestedPeerSpecifier,
  requiredPeersForSetup,
} from './init-required-peers';
import { resolveScaffoldPackageManager, scaffoldProject } from './init-scaffold';
import { createTargetPackagePreparation, declaredPackages } from './init-target-package';
import { cliLineBeside, exactVersionOf, requirementAdmits } from './init-version-lines';
import { catalogWarnings, type InitNote, type InitWarning } from './init-warnings';
import { normalizeError } from './normalize-error';
import type { OrmInitOutput } from './output/init';
import { outputSchemaSpecifier } from './output/schema-files';
import { type ImportFromProject, importFromProject } from './project-modules';
import {
  type LookUpRegistryKeywords,
  type LookUpRegistryPeers,
  lookUpRegistryKeywords,
  lookUpRegistryPeers,
} from './registry-keywords';
import { RELEASE_VERSIONS, type ReleaseVersions } from './release-versions';

function targetPackageOf(target: TargetPackage): OrmInitOutput['targetPackage'] {
  return { name: target.packageName, ...ifDefined('shortName', target.listed?.shortName) };
}

function probeWarning(
  outcome: ProbeOutcome,
  strictProbe: boolean,
): {
  readonly warning: InitWarning | undefined;
  readonly fatal: string | undefined;
} {
  switch (outcome.kind) {
    case 'ok':
      return { warning: undefined, fatal: undefined };
    // The probe ran and found an old server, which is the probe doing its job
    // rather than failing at it, so --strict-probe does not escalate it.
    case 'below-minimum':
      return {
        warning: { code: 'CLI.INIT_DATABASE_BELOW_MINIMUM', summary: outcome.message },
        fatal: undefined,
      };
    case 'no-database-url':
    case 'invalid-result':
    case 'connection-failed':
    case 'timed-out':
    case 'driver-missing':
    case 'driver-failed':
    case 'version-unreadable':
    case 'unsupported':
      return strictProbe
        ? { warning: undefined, fatal: outcome.message }
        : {
            warning: { code: 'CLI.INIT_PROBE_FAILED', summary: outcome.message },
            fatal: undefined,
          };
  }
}

/** Whether `name` is a Prisma Composer package: `@prisma/composer` or one whose name starts with `@prisma/composer-`. */
function isComposerPackage(name: string): boolean {
  return name === '@prisma/composer' || name.startsWith('@prisma/composer-');
}

function composerLineUnread(name: string): InitWarning {
  return {
    code: 'CLI.INIT_COMPOSER_LINE_UNREAD',
    summary: `init could not read the installed version of ${name}, so it left its line in package.json as it is. This project uses Prisma Composer, so list ${name} at an exact version: the one installed, or the one your Composer version names.`,
  };
}

function composerMismatch(
  composer: string,
  carried: string,
  listed: string,
  cliVersion: string,
): InitWarning {
  return {
    code: 'CLI.INIT_COMPOSER_VERSION_MISMATCH',
    summary: `prisma ${cliVersion} carries ${composer} ${carried}, but package.json lists ${composer} at ${listed}. Update Composer and prisma together, so that prisma carries the Composer version the project lists.`,
  };
}

/**
 * Whether the Composer version `prisma` depends on disagrees with the project's line: compared as
 * versions when both are exact, otherwise by whether the copy installed satisfies both.
 */
function composerDisagrees(
  carried: string,
  listed: string,
  installed: string | undefined,
): boolean {
  const [carriedExact, listedExact] = [exactVersionOf(carried), exactVersionOf(listed)];
  if (carriedExact !== undefined && listedExact !== undefined) return carriedExact !== listedExact;
  return (
    installed !== undefined &&
    [carried, listed].some((range) => requirementAdmits(range, installed) === false)
  );
}

const PINNED_BY_CLI = ['@prisma/orm-toolchain', '@prisma/orm-framework'] as const;

function specifierName(specifier: string): string {
  const at = specifier.indexOf('@', 1);
  return at === -1 ? specifier : specifier.slice(0, at);
}

function specifierLine(specifier: string): string | undefined {
  const at = specifier.indexOf('@', 1);
  return at === -1 ? undefined : specifier.slice(at + 1);
}

function cliLineUndecided(pinned: readonly (string | undefined)[], version: string): InitWarning {
  const [toolchain, framework] = pinned.map((line) => line ?? 'no line');
  return {
    code: 'CLI.INIT_PRISMA_LINE_KEPT',
    summary: `init left the prisma line as the package manager wrote it. prisma pins @prisma/orm-toolchain and @prisma/orm-framework, so its line takes the kind of range package.json lists those two at, and they are listed at ${toolchain} and ${framework}, which are not both an exact version, both a tilde or both a caret. Give both of them and prisma the same kind of range, on prisma's version ${version}, so that one update moves them together.`,
  };
}

const [FIRST_TARGET, SECOND_TARGET] = KNOWN_TARGET_PACKAGES;
const PRISMA6_ONLY_LABELS = KNOWN_TARGET_PACKAGES.filter(
  (entry) => entry.provider.writtenBy === 6,
).map((entry) => entry.label);

function causeMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export interface InitCommandDependencies {
  readonly emitScaffoldedContract: typeof emitScaffoldedContract;
  readonly importFromProject: ImportFromProject;
  readonly locateBuildScriptSetting: LocateBuildScriptSetting;
  readonly lookUpRegistryKeywords: LookUpRegistryKeywords;
  readonly lookUpRegistryPeers: LookUpRegistryPeers;
  /** The versions released with this toolchain, which init installs our packages at. */
  readonly releaseVersions: ReleaseVersions;
}

export const createInitCommand = (injected: InitCommandDependencies) =>
  defineOrmCommand({
    help: {
      summary: 'Initialize a new Prisma ORM project',
      description:
        'Scaffolds config, schema, and runtime files, installs dependencies,\n' +
        'and emits the contract. Gets you from zero to typed queries in one step.\n' +
        '\n' +
        'Run it interactively for a guided setup, or supply --target and --authoring\n' +
        'for a fully scriptable run (CI, AI coding agents, automation).\n' +
        '\n' +
        'In a Prisma 7 project, pass --from-prisma7-schema (or answer yes when asked)\n' +
        'to use the existing schema.prisma as the contract source.\n' +
        '\n' +
        `In a Prisma 6 ${PRISMA6_ONLY_LABELS.join(' or ')} project, init changes nothing: it prints how to install\n` +
        'Prisma 8 beside Prisma 6 and read schema.prisma through prisma6Schema in\n' +
        'prisma.config.ts, keeping the Prisma 6 CLI as an alias with its own config.\n' +
        'Passing --target and --authoring sets up a starter in the same project instead,\n' +
        'which breaks the Prisma 6 CLI.',
      examples: [
        'orm init',
        `orm init --target ${FIRST_TARGET.shortName} --authoring psl`,
        `orm init --target ${SECOND_TARGET.shortName} --authoring typescript --json`,
        'orm init --skip-install',
        `orm init --target ${FIRST_TARGET.shortName} --keep-previous-facade`,
        'orm init --from-prisma7-schema prisma/schema.prisma --confirm my-app',
      ],
    },
    args: {
      flags: {
        // Not flag.enum: the aliases and capitalizations init has always
        // accepted are matched in the handler, where a rejection can name
        // every allowed value.
        target: flag.string({
          brief: `Database: ${TARGET_SHORT_NAMES.join(' or ')}, or the name of the package to use for it`,
          placeholder: TARGET_FLAG_PLACEHOLDER,
        }),
        authoring: flag.string({
          brief: 'Schema authoring style: psl or typescript',
          placeholder: 'style',
        }),
        schemaPath: flag.string({
          brief: 'Where to write the starter schema',
          placeholder: 'path',
        }),
        writeEnv: flag.boolean({
          brief: 'Write a .env file from .env.example (gitignored)',
        }),
        probeDb: flag.boolean({
          brief: 'Connect to DATABASE_URL once and check the server version',
        }),
        strictProbe: flag.boolean({ brief: 'Treat a failed --probe-db as fatal' }),
        skipInstall: flag.boolean({
          brief:
            'Skip dependency installation and contract emission; the package for the database must already be installed',
        }),
        keepPreviousFacade: flag.boolean({
          brief: 'Keep the previous database package in package.json when switching databases',
        }),
        fromPrisma7Schema: flag.string({
          brief: 'Use an existing Prisma 7 schema.prisma as the contract source',
          placeholder: 'path',
        }),
      },
    },
    outputSchema: outputSchemaSpecifier('orm init'),
    installsPackages: true,
    handler: async (args, ctx) => {
      const run = createRunRecord();
      const warn = ({ code, summary }: InitWarning): void => {
        run.add({ code, severity: 'warn', summary, nextActions: [] });
      };
      const note = ({ code, summary }: InitNote): void => {
        run.add({ code, severity: 'info', summary, nextActions: [] });
      };

      /** A refusal with what the run reported before it, such as a setting it already changed. */
      const refusal = (error: unknown): CliStructuredError => {
        const refused = normalizeError(error);
        return run.failure(refused, (finding) => finding.code !== refused.code);
      };
      /** An invariant error and a cancellation are not refusals, and pass through as they are. */
      const passesThrough = (error: unknown): boolean =>
        isInvariantError(error) || (ctx.signal.aborted && error === ctx.signal.reason);
      const reportingRefusal = <T>(step: () => T): T => {
        try {
          return step();
        } catch (error) {
          throw passesThrough(error) ? error : refusal(error);
        }
      };

      const packageManager = await resolveScaffoldPackageManager({ cwd: ctx.cwd, env: ctx.env });
      const runningCli = `prisma@${ctx.cli.version}`;
      const planBuildScript = async (): Promise<BuildScriptSettingWrite | undefined> => {
        if (packageManager !== 'pnpm') return undefined;
        const file = await injected.locateBuildScriptSetting(ctx.cwd, ctx.signal);
        const plan = planBuildScriptSetting(ctx.cwd, file);
        if (plan.kind === 'warn') warn(plan.warning);
        return plan.kind === 'write' ? plan.write : undefined;
      };
      const filesWrittenBefore: string[] = [];
      let inputs: ResolvedInitInputs;
      let buildScriptSetting: BuildScriptSettingWrite | undefined;
      try {
        inputs = await resolveInitInputs({
          cwd: ctx.cwd,
          flags: args.flags,
          prompt: ctx.prompt,
          prepareTargetPackage: createTargetPackagePreparation({
            cwd: ctx.cwd,
            env: ctx.env,
            packages: ctx.packages,
            packageManager,
            install: !args.flags.skipInstall,
            beforeInstall: async () => {
              const settings = await planBuildScript();
              if (settings === undefined) return;
              note(writeBuildScriptSetting(settings, NO_FILES_CHANGED));
              filesWrittenBefore.push(settings.name);
            },
            importFromProject: injected.importFromProject,
            lookUpRegistryKeywords: injected.lookUpRegistryKeywords,
            signal: ctx.signal,
            releaseVersions: injected.releaseVersions,
            warn,
          }),
          checkPrisma7Source: createPrisma7SourceCheck({
            cwd: ctx.cwd,
            importFromProject: injected.importFromProject,
          }),
          warn,
          packageManager,
          runningCli,
          requiredPeersFor: requiredPeersForSetup({
            cwd: ctx.cwd,
            releaseVersions: injected.releaseVersions,
            providedByCli: PROVIDED_BY_CLI,
            signal: ctx.signal,
            readPublished: (name, spec, signal) =>
              injected.lookUpRegistryPeers(name, spec, { env: ctx.env, signal }),
          }),
        });
        if (!inputs.install) buildScriptSetting = await planBuildScript();
      } catch (error) {
        if (!(error instanceof InitInstallFailedBeforeWriting)) {
          throw passesThrough(error) ? error : refusal(error);
        }
        return notOk(
          run.failure(
            installFailedError(
              error.failure,
              { ...NO_FILES_CHANGED, filesWritten: filesWrittenBefore },
              'not-written',
            ),
          ),
        );
      }

      const scaffold = reportingRefusal(() =>
        scaffoldProject({ cwd: ctx.cwd, inputs, packageManager, filesWrittenBefore }),
      );
      for (const warning of scaffold.warnings) {
        warn(warning);
      }
      for (const scaffoldNote of scaffold.notes) note(scaffoldNote);
      if (buildScriptSetting !== undefined) {
        const setting = buildScriptSetting;
        note(reportingRefusal(() => writeBuildScriptSetting(setting, scaffold)));
        scaffold.filesWritten.push(setting.name);
      }

      // Prisma 7 requires CLI and client at the same version, so when the CLI
      // moves aside as @prisma/prisma7 a client below the 7 line moves with it.
      const movePackages = inputs.sideBySide?.movePackages ?? null;
      const clientMajor =
        movePackages?.clientVersion === undefined
          ? undefined
          : versionMajor(movePackages.clientVersion);
      // A client the project never declared, or one it links through a
      // workspace or catalog, is left alone: only a declared major below 7 moves.
      const moveClient = movePackages !== null && clientMajor !== undefined && clientMajor < 7;
      const peers = inputs.requiredPeers.packages.filter(
        (peer) => peer.outcome !== 'left-at-another-version',
      );
      const ormPeers = peers.filter((peer) => peer.name.startsWith('@prisma/orm-'));
      const otherPeers = peers.filter((peer) => !peer.name.startsWith('@prisma/orm-'));
      const facadePeers = installedFacadePeers(ctx.cwd, inputs.target.packageName);
      const projectLines = declaredPackages(ctx.cwd);
      const installedByLine = declaredPackages(ctx.cwd, [
        'devDependencies',
        'dependencies',
        'optionalDependencies',
      ]);
      const driverRanges = new Map([...facadePeers, ...projectLines]);
      const drivers = inputs.contribution.peerPackages
        .filter((name) => !inputs.requiredPeers.packages.some((peer) => peer.name === name))
        .map((name) =>
          installedByLine.has(name) ? name : driverSpecifier(inputs.target, name, driverRanges),
        );
      const deps = [
        inputs.requiredPeers.facade,
        ...ormPeers.map((peer) => requestedPeerSpecifier(peer, injected.releaseVersions)),
        'dotenv',
        ...drivers,
        ...otherPeers.map((peer) =>
          peer.outcome === 'already-listed'
            ? peer.name
            : requestedPeerSpecifier(peer, injected.releaseVersions),
        ),
        ...(moveClient ? ['@prisma/client@7'] : []),
      ];
      // Yarn and Bun move a listed package to its latest version when asked for it by name, and any
      // install puts a listed driver in place from its line, so init does not ask for one.
      const depsToInstall = deps.filter(
        (dep) =>
          !inputs.preinstalled.includes(dep) &&
          !(drivers.includes(dep) && installedByLine.has(dep)),
      );
      // The CLI the scaffolded scripts run is `prisma`, which carries the
      // `prisma` binary and the `prisma/config` entry the config file imports
      // `definePrismaConfig` from. Under moduleResolution 'bundler' the
      // scaffolded files reference process.env, which only typechecks with
      // Node's ambient types present; a project that already pins @types/node
      // keeps its own major.
      const cliDevDeps = [runningCli];
      const devDeps: readonly string[] = [
        ...(scaffold.hasTypesNode ? cliDevDeps : [...cliDevDeps, '@types/node']),
        ...(movePackages !== null ? ['@prisma/prisma7@7'] : []),
      ];

      const packagesMoved = [
        ...(moveClient ? ['@prisma/client@7'] : []),
        ...(movePackages !== null ? ['@prisma/prisma7@7'] : []),
      ];
      const adoptsPrisma7 = inputs.contractSource.kind === 'prisma7-schema';
      const prisma7Steps = adoptsPrisma7 ? { packagesMoved, clientMoved: moveClient } : null;

      const extraActions: NextAction[] = [];
      let packagesInstalled: OrmInitOutput['packagesInstalled']['status'] = 'skipped';
      let devDepsWritten = devDeps;
      let ormLinesWritten: ReadonlyMap<string, string> = new Map();
      const reported = (specifier: string) => {
        const name = specifierName(specifier);
        const line = ormLinesWritten.get(name);
        return line === undefined ? specifier : `${name}@${line}`;
      };
      const reportedDeps = () => {
        const named = new Set(deps.map(specifierName));
        return [
          ...deps.map(reported),
          ...[...ormLinesWritten]
            .filter(([name]) => !named.has(name) && !ormPeers.some((peer) => peer.name === name))
            .map(([name, line]) => `${name}@${line}`),
        ];
      };
      let contractEmitted = false;

      const settle = () => {
        const installed = packagesInstalled === 'installed';
        const configRenamedTo = scaffold.filesRenamed[0]?.to;
        const document: OrmInitOutput = {
          targetPackage: targetPackageOf(inputs.target),
          authoring: adoptsPrisma7 ? 'prisma7' : inputs.authoring,
          schemaPath: inputs.schemaPath,
          filesWritten: [...scaffold.filesWritten],
          filesDeleted: [...scaffold.filesDeleted],
          filesRenamed: scaffold.filesRenamed.map(({ from, to }) => ({ from, to })),
          packagesInstalled: {
            status: packagesInstalled,
            deps: installed ? reportedDeps() : [...inputs.preinstalled],
            devDeps: installed ? [...devDepsWritten] : [],
            requiredPeers: inputs.requiredPeers.packages.map(({ name, line, outcome }) => ({
              name,
              version: ormLinesWritten.get(name) ?? line,
              outcome,
            })),
          },
          contractEmitted,
          ...ifDefined(
            'prisma7',
            adoptsPrisma7
              ? {
                  schemaPath: inputs.schemaPath,
                  ...ifDefined('configRenamedTo', configRenamedTo),
                  scriptsRewritten: [...scaffold.scriptsRewritten],
                  packagesMoved,
                }
              : undefined,
          ),
        };
        return ok(
          ctx.present(
            { data: document, diagnostics: run.diagnostics() },
            initPresentations({
              document,
              nextActions: [
                ...extraActions,
                ...buildInitNextActions({
                  contractEmitted,
                  schemaPath: inputs.schemaPath,
                  prisma7: prisma7Steps,
                }),
              ],
            }),
          ),
        );
      };

      if (inputs.install) {
        const installFailure = await installProjectDependencies({
          packages: ctx.packages,
          cwd: ctx.cwd,
          deps: depsToInstall,
          devDeps,
        });
        if (installFailure !== undefined) {
          return notOk(run.failure(installFailedError(installFailure, scaffold, 'written')));
        }
        const declared = declaredPackages(ctx.cwd);
        const cliVersion = installedCliVersion(ctx.cwd);
        const wanted = new Map<string, string>();
        if ([...declared.keys()].some(isComposerPackage)) {
          const { installedVersion } = installedManifests(ctx.cwd, inputs.target.packageName);
          const leftAlone = new Set(
            inputs.requiredPeers.packages
              .filter((peer) => peer.outcome === 'left-at-another-version')
              .map((peer) => peer.name),
          );
          const names = new Set([
            inputs.target.packageName,
            ...ormPeers.map((peer) => peer.name),
            ...[...declared.keys()].filter(
              (name) =>
                (name.startsWith('@prisma/orm-') && !leftAlone.has(name)) ||
                isComposerPackage(name),
            ),
          ]);
          for (const name of names) {
            const version = installedVersion(name);
            if (version === undefined) warn(composerLineUnread(name));
            else wanted.set(name, version);
          }
          if (cliVersion !== undefined) wanted.set('prisma', cliVersion);
          for (const [composer, carried] of installedCliDependencies(ctx.cwd)) {
            const listed = wanted.get(composer) ?? declared.get(composer);
            if (
              cliVersion !== undefined &&
              isComposerPackage(composer) &&
              listed !== undefined &&
              composerDisagrees(carried, listed, installedVersion(composer))
            ) {
              warn(composerMismatch(composer, carried, listed, cliVersion));
            }
          }
        } else {
          const facadeLine = specifierLine(inputs.requiredPeers.facade);
          if (inputs.facadeAdded && facadeLine !== undefined) {
            wanted.set(inputs.target.packageName, facadeLine);
          }
          for (const peer of ormPeers.filter((peer) => peer.outcome === 'installed')) {
            wanted.set(peer.name, peer.line);
          }
          if (cliVersion !== undefined) {
            const pinned = PINNED_BY_CLI.map((name) => wanted.get(name) ?? declared.get(name));
            const cliLine = cliLineBeside(pinned, cliVersion);
            if (cliLine === undefined) warn(cliLineUndecided(pinned, cliVersion));
            else wanted.set('prisma', cliLine);
          }
        }
        const writes = reportingRefusal(() =>
          writeDependencyLines(ctx.cwd, wanted, new Set(['prisma'])),
        );
        if (writes.changed) {
          const linesFailure = await ctx.packages.installDependencies({ cwd: ctx.cwd });
          if (!linesFailure.ok) {
            return notOk(
              run.failure(
                installFailedError(
                  linesFailure.failure,
                  scaffold,
                  'written',
                  linesStillWritten(ctx.cwd, writes.written) ? wanted : undefined,
                ),
              ),
            );
          }
        }
        const listed = declaredPackages(ctx.cwd);
        ormLinesWritten = new Map(
          [...wanted.keys()].flatMap((name) => {
            const line = listed.get(name);
            return name === 'prisma' || line === undefined ? [] : [[name, line] as const];
          }),
        );
        if (cliVersion !== undefined) {
          const written = listed.get('prisma');
          devDepsWritten = devDeps.flatMap((dep) =>
            dep !== runningCli ? [dep] : written === undefined ? [] : [`prisma@${written}`],
          );
        }
        if (packageManager === 'pnpm') {
          for (const warning of catalogWarnings(ctx.cwd, [...depsToInstall, ...devDeps])) {
            warn(warning);
          }
        }
        packagesInstalled = 'installed';

        const emitStep = 'Emit the contract';
        ctx.report({ kind: 'step-started', step: emitStep });
        try {
          await injected.emitScaffoldedContract({ cwd: ctx.cwd });
          contractEmitted = true;
          ctx.report({ kind: 'step-finished', step: emitStep, outcome: 'ok' });
        } catch (error) {
          ctx.report({ kind: 'step-finished', step: emitStep, outcome: 'failed' });
          return notOk(
            run.failure(
              emitFailedError(causeMessage(error), {
                ...scaffold,
                packagesInstalled: { deps: reportedDeps(), devDeps: devDepsWritten },
              }),
            ),
          );
        }
      } else {
        const depsAtTheirLines = deps.map((dep) => {
          const line = projectLines.get(dep);
          return line === undefined ? dep : `${dep}@${line}`;
        });
        extraActions.push(
          chooseAction(
            `Install the project dependencies with your package manager: ${depsAtTheirLines.map(quoteSpec).join(', ')} (and ${devDeps.map(quoteSpec).join(', ')} as development dependencies)`,
          ),
        );
      }

      // Opt-in, and after the install so the target driver is resolvable from
      // the project's own node_modules.
      if (inputs.probeDb) {
        const outcome = await probeServerVersion({
          databaseUrl: ctx.env['DATABASE_URL'],
          packageName: inputs.target.packageName,
          contribution: inputs.contribution,
        });
        const probe = probeWarning(outcome, inputs.strictProbe);
        if (probe.warning !== undefined) {
          warn(probe.warning);
        }
        if (probe.fatal !== undefined) {
          return notOk(
            refusal(
              errorInitProbeFailed({ cause: probe.fatal, filesWritten: scaffold.filesWritten }),
            ),
          );
        }
      }

      return settle();
    },
  });

export const initCommand = createInitCommand({
  emitScaffoldedContract,
  importFromProject,
  locateBuildScriptSetting,
  lookUpRegistryKeywords,
  lookUpRegistryPeers,
  releaseVersions: RELEASE_VERSIONS,
});
