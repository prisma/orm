import { ifDefined } from '@internal/utils/defined';
import { flag } from '@prisma/cli-engine';
import type { NextAction } from '@prisma/cli-engine/protocol';
import { notOk, ok } from '@prisma/cli-engine/protocol';
import { buildCatalogWarnings } from '../commands/init/catalog-warnings';
import { quoteSpec } from '../commands/init/detect-package-manager';
import { errorInitProbeFailed } from '../commands/init/errors';
import { versionMajor } from '../commands/init/prisma7-detect';
import { type ProbeOutcome, probeServerVersion } from '../commands/init/probe-db';
import {
  KNOWN_TARGET_PACKAGES,
  TARGET_FLAG_PLACEHOLDER,
  TARGET_SHORT_NAMES,
  type TargetPackage,
} from '../commands/init/target-packages';
import { chooseAction } from '../utils/next-actions';
import { runFindingsCollector } from './db/run-findings';
import { defineOrmCommand } from './define-command';
import { buildInitNextActions, initPresentations } from './init-blocks';
import { emitFailedError, installFailedError, NO_FILES_CHANGED } from './init-diagnostics';
import { emitScaffoldedContract } from './init-emit';
import {
  InitInstallFailedBeforeWriting,
  type ResolvedInitInputs,
  resolveInitInputs,
} from './init-inputs';
import { installProjectDependencies, PROVIDED_BY_CLI } from './init-packages';
import { createPrisma7SourceCheck } from './init-prisma7-check';
import {
  installedCliDependencies,
  installedCliVersion,
  installedManifests,
  requiredPeerSpecifier,
  requiredPeersForSetup,
} from './init-required-peers';
import { resolveScaffoldPackageManager, scaffoldProject } from './init-scaffold';
import { createTargetPackagePreparation, declaredPackages } from './init-target-package';
import { cliLineBeside, exactVersionOf, requirementAdmits } from './init-version-lines';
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

function targetPackageOf(target: TargetPackage): OrmInitOutput['targetPackage'] {
  return { name: target.packageName, ...ifDefined('shortName', target.listed?.shortName) };
}

function probeWarning(
  outcome: ProbeOutcome,
  strictProbe: boolean,
): {
  readonly warning: string | undefined;
  readonly fatal: string | undefined;
} {
  switch (outcome.kind) {
    case 'ok':
      return { warning: undefined, fatal: undefined };
    // The probe ran and found an old server, which is the probe doing its job
    // rather than failing at it, so --strict-probe does not escalate it.
    case 'below-minimum':
      return { warning: outcome.message, fatal: undefined };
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
        : { warning: outcome.message, fatal: undefined };
  }
}

const LATEST_CLI = 'prisma@latest';
/** Whether `written` is the pre-release `wanted` names with a tilde or a caret, as pnpm writes every pre-release line. */
function isPreReleaseWrittenExactly(written: string | undefined, wanted: string): boolean {
  return /^[~^]/.test(wanted) && wanted.includes('-') && written === wanted.slice(1);
}

/** Whether `name` is a Prisma Composer package: `@prisma/composer` or one whose name starts with `@prisma/composer-`. */
function isComposerPackage(name: string): boolean {
  return name === '@prisma/composer' || name.startsWith('@prisma/composer-');
}

function asLines(lines: ReadonlyMap<string, string>): string {
  return [...lines].map(([name, version]) => `"${name}": "${version}"`).join(', ');
}

function composerLinesNotExact(lines: ReadonlyMap<string, string>): string {
  return `package.json uses Prisma Composer, so every Prisma line must be exact, but the package manager wrote some with a range, as npm does with its save prefix on an exact version. Set these lines by hand, then install: ${asLines(lines)}.`;
}

function composerLineUnread(name: string): string {
  return `init could not read the installed version of ${name}, so it left its line in package.json as it is. This project uses Prisma Composer, so list ${name} at an exact version: the one installed, or the one your Composer version names.`;
}

function composerMismatch(
  composer: string,
  carried: string,
  listed: string,
  cliVersion: string,
): string {
  return `prisma ${cliVersion} carries ${composer} ${carried}, but package.json lists ${composer} at ${listed}. Update Composer and prisma together, so that prisma carries the Composer version the project lists.`;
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

function specifierName(specifier: string): string {
  const at = specifier.indexOf('@', 1);
  return at === -1 ? specifier : specifier.slice(0, at);
}

const PINNED_BY_CLI = ['@prisma/orm-toolchain', '@prisma/orm-framework'] as const;

function cliLineUndecided(pinned: readonly (string | undefined)[], version: string): string {
  const [toolchain, framework] = pinned.map((line) => line ?? 'no line');
  return `init left the prisma line as the package manager wrote it. prisma pins @prisma/orm-toolchain and @prisma/orm-framework, so its line takes the kind of range package.json lists those two at, and they are listed at ${toolchain} and ${framework}, which are not both an exact version, both a tilde or both a caret. Give both of them and prisma the same kind of range, on prisma's version ${version}, so that one update moves them together.`;
}

function cliLineNotWritten(written: string | undefined, wanted: string): string {
  return `${written === undefined ? 'package.json does not list prisma' : `package.json lists prisma at ${written}`}, but init asked for ${wanted}, the same kind of range as the Prisma ORM lines, so that one update moves them together. Set the prisma line in devDependencies to "${wanted}" by hand. A package manager can write a line other than the one it is given, as npm does with its save prefix on an exact version, or with save-exact or save-prefix set in .npmrc.`;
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
  readonly lookUpRegistryKeywords: LookUpRegistryKeywords;
  readonly lookUpRegistryPeers: LookUpRegistryPeers;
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
      const findings = runFindingsCollector();
      const warn = (text: string): void => {
        findings.add({
          code: 'CLI.INIT_WARNING',
          severity: 'warn',
          summary: text,
          nextActions: [],
        });
      };

      const packageManager = await resolveScaffoldPackageManager({ cwd: ctx.cwd, env: ctx.env });
      let inputs: ResolvedInitInputs;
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
            importFromProject: injected.importFromProject,
            lookUpRegistryKeywords: injected.lookUpRegistryKeywords,
            signal: ctx.signal,
          }),
          checkPrisma7Source: createPrisma7SourceCheck({
            cwd: ctx.cwd,
            importFromProject: injected.importFromProject,
          }),
          warn,
          packageManager,
          requiredPeersFor: requiredPeersForSetup({
            cwd: ctx.cwd,
            providedByCli: PROVIDED_BY_CLI,
            signal: ctx.signal,
            readPublished: (name, spec, signal) =>
              injected.lookUpRegistryPeers(name, spec, { env: ctx.env, signal }),
          }),
        });
      } catch (error) {
        if (!(error instanceof InitInstallFailedBeforeWriting)) {
          throw error;
        }
        return notOk(findings.failure(installFailedError(error.failure, NO_FILES_CHANGED)));
      }
      for (const warning of inputs.warnings) {
        warn(warning);
      }

      const scaffold = scaffoldProject({ cwd: ctx.cwd, inputs, packageManager });
      for (const warning of scaffold.warnings) {
        warn(warning);
      }
      for (const note of scaffold.notes) {
        findings.add({ code: 'CLI.INIT_NOTE', severity: 'info', summary: note, nextActions: [] });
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
      const drivers = inputs.contribution.peerPackages.filter(
        (name) => !inputs.requiredPeers.packages.some((peer) => peer.name === name),
      );
      const deps = [
        inputs.requiredPeers.facade,
        ...ormPeers.map(requiredPeerSpecifier),
        'dotenv',
        ...drivers,
        ...otherPeers.map((peer) =>
          peer.outcome === 'already-listed' ? peer.name : requiredPeerSpecifier(peer),
        ),
        ...(moveClient ? ['@prisma/client@7'] : []),
      ];
      const depsToInstall = deps.filter((dep) => !inputs.preinstalled.includes(dep));
      // The CLI the scaffolded scripts run is `prisma`, which carries the
      // `prisma` binary and the `prisma/config` entry the config file imports
      // `definePrismaConfig` from. Under moduleResolution 'bundler' the
      // scaffolded files reference process.env, which only typechecks with
      // Node's ambient types present; a project that already pins @types/node
      // keeps its own major.
      const cliDevDeps = [LATEST_CLI];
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
            { data: document, diagnostics: findings.diagnostics() },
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
          return notOk(findings.failure(installFailedError(installFailure, scaffold)));
        }
        const cliVersion = installedCliVersion(ctx.cwd);
        if (cliVersion !== undefined) {
          if ([...declaredPackages(ctx.cwd).keys()].some(isComposerPackage)) {
            const { installedVersion } = installedManifests(ctx.cwd, inputs.target.packageName);
            const leftAlone = new Set(
              inputs.requiredPeers.packages
                .filter((peer) => peer.outcome === 'left-at-another-version')
                .map((peer) => peer.name),
            );
            const ormNames = [
              ...new Set([
                inputs.target.packageName,
                ...ormPeers.map((peer) => peer.name),
                ...[...declaredPackages(ctx.cwd).keys()].filter(
                  (name) => name.startsWith('@prisma/orm-') && !leftAlone.has(name),
                ),
                ...[...declaredPackages(ctx.cwd).keys()].filter(isComposerPackage),
              ]),
            ];
            for (const name of ormNames.filter((name) => installedVersion(name) === undefined)) {
              warn(composerLineUnread(name));
            }
            const wanted = new Map([
              ...ormNames.flatMap((name) => {
                const version = installedVersion(name);
                return version === undefined ? [] : [[name, version] as const];
              }),
              ['prisma', cliVersion] as const,
            ]);
            const before = declaredPackages(ctx.cwd);
            const toWrite = [...wanted].filter(([name, version]) => before.get(name) !== version);
            const listedAsDev = declaredPackages(ctx.cwd, ['devDependencies']);
            const specifiers = (dev: boolean) =>
              toWrite
                .filter(([name]) => (name === 'prisma' || listedAsDev.has(name)) === dev)
                .map(([name, version]) => `${name}@${version}`);
            if (toWrite.length > 0) {
              const pinFailure = await installProjectDependencies({
                packages: ctx.packages,
                cwd: ctx.cwd,
                deps: specifiers(false),
                devDeps: specifiers(true),
              });
              if (pinFailure !== undefined) {
                return notOk(
                  findings.failure(
                    installFailedError(pinFailure, scaffold, [
                      chooseAction(
                        `This project uses Prisma Composer, so every Prisma line is exact. Set these lines in package.json, then install: ${asLines(wanted)}`,
                      ),
                    ]),
                  ),
                );
              }
            }
            const after = declaredPackages(ctx.cwd);
            if ([...wanted].some(([name, version]) => after.get(name) !== version)) {
              warn(composerLinesNotExact(wanted));
            }
            ormLinesWritten = new Map(
              ormNames.flatMap((name) => {
                const line = after.get(name);
                return line === undefined ? [] : [[name, line] as const];
              }),
            );
            for (const [composer, carried] of installedCliDependencies(ctx.cwd)) {
              const listed = after.get(composer);
              if (
                isComposerPackage(composer) &&
                listed !== undefined &&
                composerDisagrees(carried, listed, installedVersion(composer))
              ) {
                warn(composerMismatch(composer, carried, listed, cliVersion));
              }
            }
          } else {
            const declared = declaredPackages(ctx.cwd);
            const pinned = PINNED_BY_CLI.map((name) => declared.get(name));
            const cliLine = cliLineBeside(pinned, cliVersion);
            if (cliLine === undefined) {
              warn(cliLineUndecided(pinned, cliVersion));
            } else if (declared.get('prisma') !== cliLine) {
              const lineFailure = await installProjectDependencies({
                packages: ctx.packages,
                cwd: ctx.cwd,
                deps: [],
                devDeps: [`prisma@${cliLine}`],
              });
              if (lineFailure !== undefined) {
                return notOk(findings.failure(installFailedError(lineFailure, scaffold)));
              }
            }
            const writtenCli = declaredPackages(ctx.cwd).get('prisma');
            if (
              cliLine !== undefined &&
              writtenCli !== cliLine &&
              !isPreReleaseWrittenExactly(writtenCli, cliLine)
            ) {
              warn(cliLineNotWritten(writtenCli, cliLine));
            }
          }
          const written = declaredPackages(ctx.cwd).get('prisma');
          devDepsWritten = devDeps.flatMap((dep) =>
            dep !== LATEST_CLI ? [dep] : written === undefined ? [] : [`prisma@${written}`],
          );
        }
        if (packageManager === 'pnpm') {
          for (const warning of buildCatalogWarnings(ctx.cwd, [...depsToInstall, ...devDeps])) {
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
            findings.failure(
              emitFailedError(causeMessage(error), {
                ...scaffold,
                packagesInstalled: { deps: reportedDeps(), devDeps: devDepsWritten },
              }),
            ),
          );
        }
      } else {
        extraActions.push(
          chooseAction(
            `Install the project dependencies with your package manager: ${deps.map(quoteSpec).join(', ')} (and ${devDeps.map(quoteSpec).join(', ')} as development dependencies)`,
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
            normalizeError(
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
  lookUpRegistryKeywords,
  lookUpRegistryPeers,
});
