import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import type { MountedTree, PackageManagerId, PackageManagerRunner } from '@prisma/cli-engine';
import { createTestCli } from '@prisma/cli-engine/testing';
import { timeouts } from '@repo/test-utils';
import { basename, join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { BIN_COMMANDS, BIN_GROUPS } from '../../src/orm/cli';
import { createInitCommand } from '../../src/orm/init';
import type { ReleaseVersion } from '../../src/orm/init-release';
import { importFromProject } from '../../src/orm/project-modules';
import {
  type LookUpReleaseVersion,
  REGISTRY_LOOKUP_TIMEOUT_MILLIS,
} from '../../src/orm/registry-keywords';
import { initWarningDiagnostics, initWarnings } from '../helpers/init-warnings';
import { noRegistryLookup, noRegistryPeersLookup } from '../utils/registry-keywords';
import { createTestProjectDir } from '../utils/test-project-dir';

const emit = vi.fn();
/** What the registry says the database package's version from the running prisma's release is. */
let release: ReleaseVersion;
const releaseAsked: { readonly packageName: string; readonly toolchainVersion: string }[] = [];
/** The `@prisma/orm-toolchain` init runs from; `undefined` outside a published toolchain. */
let toolchain: string | undefined;

/** The production tree, with `init` rebuilt around the injected fake emit. */
const commands: MountedTree = {
  ...BIN_COMMANDS,
  'orm init': createInitCommand({
    emitScaffoldedContract: emit,
    importFromProject,
    lookUpRegistryKeywords: noRegistryLookup,
    lookUpRegistryPeers: noRegistryPeersLookup,
    lookUpReleaseVersion: async (packageName, toolchainVersion) => {
      releaseAsked.push({ packageName, toolchainVersion });
      return release;
    },
    readToolchainVersion: () => toolchain,
  }),
};
const groups = BIN_GROUPS;

interface RunnerCall {
  readonly file: string;
  readonly args: readonly string[];
  readonly cwd: string;
}

interface ScriptedResult {
  readonly exitCode: number;
  readonly stderr: string;
}

let projectDir: string;
let calls: RunnerCall[];
let script: ScriptedResult[];
let onRun: (args: readonly string[]) => ScriptedResult | undefined;

const PNPM_WORKSPACE_LEAK =
  'ERR_PNPM_WORKSPACE_PKG_NOT_FOUND  In : "@prisma/orm-postgres@workspace:*" is in the dependencies but no package named "@prisma/orm-postgres" is present in the workspace';

beforeEach(() => {
  projectDir = createTestProjectDir('orm-init-install');
  calls = [];
  script = [];
  onRun = () => undefined;
  release = { kind: 'no-toolchain-peer' };
  releaseAsked.length = 0;
  toolchain = '8.0.0-rc.29';
  emit.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  rmSync(projectDir, { recursive: true, force: true });
});

const runner: PackageManagerRunner = async (request) => {
  calls.push({ file: request.file, args: [...request.args], cwd: request.cwd });
  return onRun(request.args) ?? script.shift() ?? { exitCode: 0, stderr: '' };
};

/** The version of the `prisma` CLI the harness runs init under. */
const RUNNING_CLI = '8.0.0-rc.45';

function harness(packageManager?: PackageManagerId, version: string = RUNNING_CLI) {
  return createTestCli({
    commands,
    groups,
    packageManagerRunner: runner,
    version,
    ...(packageManager === undefined ? {} : { packageManager }),
  });
}

function scaffoldArgv(...extra: string[]): string[] {
  return ['orm', 'init', '--target', 'postgres', '--authoring', 'psl', ...extra];
}

function skillCalls(): readonly RunnerCall[] {
  return calls.filter((call) => call.args.includes('skills'));
}

describe('the database package init installs', () => {
  const firstInstall = () => calls[0]?.args;

  const releaseWarnings = (run: Parameters<typeof initWarningDiagnostics>[0]) =>
    initWarningDiagnostics(run).filter(
      ({ code }) => code === 'CLI.INIT_TARGET_PACKAGE_RELEASE_UNREAD',
    );

  it(
    "is the version from the running toolchain's release, not the one latest names",
    async () => {
      release = { kind: 'found', version: '8.0.0-rc.29' };

      const run = await harness(undefined, '8.0.0-rc.45').run(scaffoldArgv(), { cwd: projectDir });

      expect({
        exitCode: run.exitCode,
        firstInstall: firstInstall(),
        releaseAsked,
        warnings: releaseWarnings(run),
      }).toEqual({
        exitCode: 0,
        firstInstall: ['add', '@prisma/orm-postgres@8.0.0-rc.29', 'dotenv', 'pg'],
        releaseAsked: [{ packageName: '@prisma/orm-postgres', toolchainVersion: '8.0.0-rc.29' }],
        warnings: [],
      });
    },
    timeouts.coldTransformImport,
  );

  it(
    'is installed by its name, without a warning, when no version names a toolchain peer',
    async () => {
      const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

      expect({ firstInstall: firstInstall(), warnings: releaseWarnings(run) }).toEqual({
        firstInstall: ['add', '@prisma/orm-postgres', 'dotenv', 'pg'],
        warnings: [],
      });
    },
    timeouts.coldTransformImport,
  );

  it(
    'is installed by its name, and the run says the registry could not be read, naming it',
    async () => {
      release = {
        kind: 'unread',
        registry: 'https://registry.example.test',
        cause: 'the registry did not answer within 10 seconds',
      };

      const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

      expect({ firstInstall: firstInstall(), warnings: releaseWarnings(run) }).toEqual({
        firstInstall: ['add', '@prisma/orm-postgres', 'dotenv', 'pg'],
        warnings: [
          {
            code: 'CLI.INIT_TARGET_PACKAGE_RELEASE_UNREAD',
            summary: expect.stringContaining(
              'the registry https://registry.example.test could not be read (the registry did not answer within 10 seconds)',
            ),
          },
        ],
      });
    },
    timeouts.coldTransformImport,
  );

  it(
    'is installed by its name, and the run says why, when init does not run from a published toolchain',
    async () => {
      toolchain = undefined;

      const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

      expect({
        firstInstall: firstInstall(),
        releaseAsked,
        warnings: releaseWarnings(run),
      }).toEqual({
        firstInstall: ['add', '@prisma/orm-postgres', 'dotenv', 'pg'],
        releaseAsked: [],
        warnings: [
          {
            code: 'CLI.INIT_TARGET_PACKAGE_RELEASE_UNREAD',
            summary: expect.stringContaining('not running from a published @prisma/orm-toolchain'),
          },
        ],
      });
    },
    timeouts.coldTransformImport,
  );

  it(
    'stops init before it installs anything when no version accepts the running toolchain',
    async () => {
      release = {
        kind: 'none-admits',
        registry: 'https://registry.npmjs.org',
        newest: { version: '8.0.0-rc.28', toolchainRange: '8.0.0-rc.28' },
      };

      const run = await harness().run([...scaffoldArgv(), '--json'], { cwd: projectDir });
      const error = run.envelope?.ok === false ? run.envelope.error : undefined;

      expect({ exitCode: run.exitCode, code: error?.code, calls, why: error?.why }).toEqual({
        exitCode: 2,
        code: 'CLI.INIT_TARGET_PACKAGE_RELEASE_NOT_FOUND',
        calls: [],
        why: expect.stringContaining(
          'Its newest version, 8.0.0-rc.28, accepts @prisma/orm-toolchain 8.0.0-rc.28.',
        ),
      });
      expect(JSON.stringify(error?.nextActions)).toContain(
        'Run `prisma orm init` from a prisma whose @prisma/orm-toolchain',
      );
    },
    timeouts.coldTransformImport,
  );

  it(
    'does not blame the prisma build for a failed install of the other packages',
    async () => {
      writeFileSync(
        join(projectDir, 'package.json'),
        `${JSON.stringify({
          name: 'app',
          devDependencies: { dotenv: '^16.0.0' },
          peerDependencies: { pg: '^8.20.0' },
        })}\n`,
        'utf-8',
      );
      onRun = (args) =>
        args.includes('dotenv') && !args.includes('-D')
          ? { exitCode: 1, stderr: 'ERR_PNPM_FETCH_404' }
          : undefined;

      const run = await harness('pnpm', '0.0.0-pr.123.abc').run([...scaffoldArgv(), '--json'], {
        cwd: projectDir,
      });
      const error = run.envelope?.ok === false ? run.envelope.error : undefined;

      expect({
        code: error?.code,
        installs: calls.map((call) => call.args),
        blamesPrisma: error?.why?.includes('prisma@'),
      }).toEqual({
        code: 'CLI.INIT_INSTALL_FAILED',
        installs: [
          ['add', '@prisma/orm-postgres'],
          ['add', 'dotenv', 'pg'],
        ],
        blamesPrisma: false,
      });
    },
    timeouts.coldTransformImport,
  );
});

describe('the printed Prisma 6 setup', () => {
  async function prisma6Run(
    releaseOf: ReleaseVersion,
    options: {
      readonly toolchain?: string | undefined;
      readonly lookUp?: LookUpReleaseVersion;
      readonly facadeInstalled?: boolean;
    } = {},
  ) {
    const peersAsked: string[] = [];
    const lookUpsAsked: string[] = [];
    const prisma6Commands: MountedTree = {
      ...BIN_COMMANDS,
      'orm init': createInitCommand({
        emitScaffoldedContract: emit,
        importFromProject,
        lookUpRegistryKeywords: noRegistryLookup,
        lookUpRegistryPeers: async (packageName, spec) => {
          peersAsked.push(`${packageName}@${spec}`);
          return undefined;
        },
        lookUpReleaseVersion: async (packageName, toolchainVersion, lookUpOptions) => {
          lookUpsAsked.push(packageName);
          return options.lookUp === undefined
            ? releaseOf
            : options.lookUp(packageName, toolchainVersion, lookUpOptions);
        },
        readToolchainVersion: () => ('toolchain' in options ? options.toolchain : '8.0.0-rc.29'),
      }),
    };
    // Outside the CLI's fixture app, whose own installed facades would be read first.
    const project = mkdtempSync(join(tmpdir(), 'orm-init-prisma6-release-'));
    onTestFinished(() => rmSync(project, { recursive: true, force: true }));
    writeFileSync(
      join(project, 'package.json'),
      `${JSON.stringify({ name: 'p6-shop', devDependencies: { prisma: '^6.19.0' } })}\n`,
      'utf-8',
    );
    if (options.facadeInstalled === true) {
      mkdirSync(join(project, 'node_modules/@prisma/orm-mongo'), { recursive: true });
      writeFileSync(
        join(project, 'node_modules/@prisma/orm-mongo/package.json'),
        JSON.stringify({
          name: '@prisma/orm-mongo',
          version: '8.0.0-rc.29',
          peerDependencies: { '@prisma/orm-framework': '8.0.0-rc.29' },
        }),
        'utf-8',
      );
    }
    mkdirSync(join(project, 'prisma'), { recursive: true });
    writeFileSync(
      join(project, 'prisma/schema.prisma'),
      'datasource db {\n  provider = "mongodb"\n  url      = env("MONGO_URL")\n}\n',
      'utf-8',
    );
    const run = await createTestCli({
      commands: prisma6Commands,
      groups,
      packageManagerRunner: runner,
      version: RUNNING_CLI,
    }).run(['orm', 'init', '--json'], { cwd: project });
    const error = run.envelope?.ok === false ? run.envelope.error : undefined;
    return { run, error, peersAsked, lookUpsAsked };
  }

  it(
    "reads the database package at its version from the running toolchain's release",
    async () => {
      const { error, peersAsked } = await prisma6Run({ kind: 'found', version: '8.0.0-rc.29' });

      expect({ code: error?.code, facadeAsked: peersAsked[0] }).toEqual({
        code: 'CLI.INIT_PRISMA6_SCHEMA_FOUND',
        facadeAsked: '@prisma/orm-mongo@8.0.0-rc.29',
      });
    },
    timeouts.coldTransformImport,
  );

  it(
    'says so when the registry could not be read, and reads the package at latest',
    async () => {
      const { run, error, peersAsked } = await prisma6Run({
        kind: 'unread',
        registry: 'https://registry.example.test',
        cause: 'the registry answered with status 503',
      });

      expect({
        code: error?.code,
        facadeAsked: peersAsked[0],
        warnings: initWarningDiagnostics(run).filter(
          ({ code }) => code === 'CLI.INIT_TARGET_PACKAGE_RELEASE_UNREAD',
        ),
      }).toEqual({
        code: 'CLI.INIT_PRISMA6_SCHEMA_FOUND',
        facadeAsked: '@prisma/orm-mongo@latest',
        warnings: [
          {
            code: 'CLI.INIT_TARGET_PACKAGE_RELEASE_UNREAD',
            summary: expect.stringContaining('https://registry.example.test could not be read'),
          },
        ],
      });
    },
    timeouts.coldTransformImport,
  );

  const unreadSummaries = (run: Parameters<typeof initWarningDiagnostics>[0]) =>
    initWarningDiagnostics(run)
      .filter(({ code }) => code === 'CLI.INIT_TARGET_PACKAGE_RELEASE_UNREAD')
      .map(({ summary }) => summary);

  it(
    'says so when init does not run from a published toolchain, and asks the registry nothing about the release',
    async () => {
      const { run, lookUpsAsked } = await prisma6Run(
        { kind: 'found', version: '8.0.0-rc.29' },
        { toolchain: undefined },
      );

      expect({ lookUpsAsked, warnings: unreadSummaries(run) }).toEqual({
        lookUpsAsked: [],
        warnings: [expect.stringContaining('not running from a published @prisma/orm-toolchain')],
      });
    },
    timeouts.coldTransformImport,
  );

  it(
    'says so when the registry reads run out of time',
    async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      onTestFinished(() => {
        vi.useRealTimers();
      });
      const pending = prisma6Run(
        { kind: 'found', version: '8.0.0-rc.29' },
        {
          lookUp: (_packageName, _toolchainVersion, { signal }) =>
            new Promise((_resolve, reject) => {
              signal.addEventListener('abort', () => reject(signal.reason), { once: true });
            }),
        },
      );
      let settled = false;
      void pending.finally(() => {
        settled = true;
      });
      while (!settled) {
        await vi.advanceTimersByTimeAsync(REGISTRY_LOOKUP_TIMEOUT_MILLIS);
      }
      const { run, error } = await pending;

      expect({ code: error?.code, warnings: unreadSummaries(run) }).toEqual({
        code: 'CLI.INIT_PRISMA6_SCHEMA_FOUND',
        warnings: [expect.stringContaining('the registry reads ran out of time')],
      });
    },
    timeouts.coldTransformImport,
  );

  it(
    'fails with an error the release lookup raises before the time limit, not as a timeout',
    async () => {
      const { run, error } = await prisma6Run(
        { kind: 'found', version: '8.0.0-rc.29' },
        {
          lookUp: async () => {
            throw new Error('the lookup broke');
          },
        },
      );

      expect({
        code: error?.code,
        failure: JSON.stringify(error).includes('the lookup broke'),
        warnings: unreadSummaries(run),
      }).toEqual({ code: 'CLI.UNEXPECTED', failure: true, warnings: [] });
    },
    timeouts.coldTransformImport,
  );

  it(
    'asks the registry nothing about the release when the database package is installed',
    async () => {
      const { lookUpsAsked } = await prisma6Run(
        { kind: 'found', version: '8.0.0-rc.29' },
        { facadeInstalled: true },
      );

      expect(lookUpsAsked).toEqual([]);
    },
    timeouts.coldTransformImport,
  );

  it(
    'stops with the same error as the install when no version accepts the running toolchain',
    async () => {
      const { error, peersAsked } = await prisma6Run({
        kind: 'none-admits',
        registry: 'https://registry.npmjs.org',
        newest: { version: '8.0.0-rc.28', toolchainRange: '8.0.0-rc.28' },
      });

      expect({ code: error?.code, peersAsked }).toEqual({
        code: 'CLI.INIT_TARGET_PACKAGE_RELEASE_NOT_FOUND',
        peersAsked: [],
      });
    },
    timeouts.coldTransformImport,
  );
});

describe('the prisma init installs', () => {
  const devInstalls = () =>
    calls.filter((call) => call.args.includes('-D')).map((call) => call.args);

  it(
    'is the version of the prisma that runs it, not prisma@latest',
    async () => {
      const run = await harness(undefined, '8.0.0-dev.7').run(scaffoldArgv(), { cwd: projectDir });

      expect({ exitCode: run.exitCode, devInstalls: devInstalls() }).toEqual({
        exitCode: 0,
        devInstalls: [['add', '-D', 'prisma@8.0.0-dev.7', '@types/node']],
      });
    },
    timeouts.coldTransformImport,
  );

  it(
    'is named in the install step it prints under --skip-install',
    async () => {
      const run = await harness(undefined, '8.0.0-rc.45').run(
        [...scaffoldArgv('--skip-install'), '--json'],
        { cwd: projectDir },
      );

      expect(JSON.stringify(run.envelope)).toContain('prisma@8.0.0-rc.45');
      expect(JSON.stringify(run.envelope)).not.toContain('prisma@latest');
    },
    timeouts.coldTransformImport,
  );

  it(
    'is named when its install fails, and the failure says the running build may not be published',
    async () => {
      onRun = (args) =>
        args.includes('-D')
          ? { exitCode: 1, stderr: 'ERR_PNPM_NO_MATCHING_VERSION No matching version found' }
          : undefined;

      const run = await harness('pnpm', '0.0.0-pr.123.abc').run([...scaffoldArgv(), '--json'], {
        cwd: projectDir,
      });
      const error = run.envelope?.ok === false ? run.envelope.error : undefined;

      expect({
        code: error?.code,
        why: error?.why,
        retry: error?.nextActions.find((action) => action.kind === 'run-command'),
      }).toEqual({
        code: 'CLI.INIT_INSTALL_FAILED',
        why: expect.stringContaining(
          'init installs prisma@0.0.0-pr.123.abc, the version of prisma that is running. If that build is not published, as for a local or preview build, run init from a published prisma.',
        ),
        retry: expect.objectContaining({
          command: 'pnpm add -D prisma@0.0.0-pr.123.abc @types/node',
        }),
      });
    },
    timeouts.coldTransformImport,
  );
});

describe('init installs', () => {
  function installedAt(name: string, version: string, extra: Record<string, unknown> = {}): void {
    const dir = join(projectDir, 'node_modules', ...name.split('/'));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version, ...extra }), 'utf-8');
  }

  /** Installs `prisma`, and a facade naming the toolchain and the framework at `peerRange`. */
  function cliAndFacadeAt(facadeVersion: string, peerRange: string, cliVersion: string): void {
    installedAt('prisma', cliVersion, { dependencies: { '@prisma/cli-engine': '0.1.1' } });
    installedAt('@prisma/orm-postgres', facadeVersion, {
      peerDependencies: {
        '@prisma/orm-framework': peerRange,
        '@prisma/orm-toolchain': peerRange,
        pg: '^8.22.0',
      },
    });
    installedAt('@prisma/orm-framework', peerRange.replace(/^[~^]/, ''));
    installedAt('@prisma/orm-toolchain', peerRange.replace(/^[~^]/, ''));
  }

  const engineCall = () =>
    calls.find((call) => call.args.some((arg) => arg.startsWith('@prisma/cli-engine')));

  function readManifest(): Record<string, unknown> {
    const manifestPath = join(projectDir, 'package.json');
    return existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf-8')) : {};
  }

  function installedVersion(name: string): string {
    const manifestPath = join(projectDir, 'node_modules', ...name.split('/'), 'package.json');
    return existsSync(manifestPath)
      ? String(JSON.parse(readFileSync(manifestPath, 'utf-8')).version)
      : '1.0.0';
  }

  /**
   * Writes a line for each package an `add` names, as a package manager does: a caret on the
   * installed version for a bare name or a dist-tag, and `lineFor` of anything else.
   */
  function packageManagerWrites(lineFor: (asked: string) => string | undefined): void {
    onRun = (args) => {
      if (args[0] !== 'add') return undefined;
      const field = args.includes('-D') ? 'devDependencies' : 'dependencies';
      const manifest = readManifest();
      const lines: Record<string, unknown> = { ...(manifest[field] as Record<string, unknown>) };
      for (const arg of args.slice(1).filter((arg) => !arg.startsWith('-'))) {
        const at = arg.indexOf('@', 1);
        const name = at === -1 ? arg : arg.slice(0, at);
        const asked = at === -1 ? 'latest' : arg.slice(at + 1);
        const line = asked === 'latest' ? `^${installedVersion(name)}` : lineFor(asked);
        if (line === undefined) delete lines[name];
        else lines[name] = line;
      }
      writeFileSync(
        join(projectDir, 'package.json'),
        `${JSON.stringify({ ...manifest, [field]: lines })}\n`,
        'utf-8',
      );
      return undefined;
    };
  }

  /** pnpm writes the line it is given, except an exact version for a pre-release. */
  const pnpmLine = (asked: string) =>
    /-/.test(asked) && /^[~^]/.test(asked) ? asked.slice(1) : asked;
  /** npm adds its save prefix to an exact version. */
  const npmLine = (asked: string) => (/^[~^]/.test(asked) ? asked : `^${asked}`);

  /** The runs of `<manager> install` with no package names, which install package.json as written. */
  const plainInstalls = () => calls.filter((call) => call.args[0] === 'install');

  function listsBefore(dependencies: Record<string, string>): void {
    writeFileSync(
      join(projectDir, 'package.json'),
      `${JSON.stringify({ name: 'app', dependencies })}\n`,
      'utf-8',
    );
  }

  const askedCli = (args: readonly string[]) =>
    args.find((arg) => arg.startsWith('prisma@'))?.slice('prisma@'.length);

  const cliCalls = () => calls.filter((call) => askedCli(call.args) !== undefined);

  function listed(field: string, name: string): string | undefined {
    const lines = readManifest()[field];
    return typeof lines === 'object' && lines !== null && name in lines
      ? String(Reflect.get(lines, name))
      : undefined;
  }

  const cliLine = () => listed('devDependencies', 'prisma');

  const cliWarnings = (run: Parameters<typeof initWarnings>[0]) =>
    initWarningDiagnostics(run)
      .filter(({ code }) => code === 'CLI.INIT_PRISMA_LINE_KEPT')
      .map(({ summary }) => summary);

  it.each([
    ['at GA, under pnpm', pnpmLine, '8.1.0', '~8.1.0', '8.1.2', '^8.1.0', '^8.1.2', 1],
    ['at GA, under npm', npmLine, '8.1.0', '~8.1.0', '8.1.2', '^8.1.0', '^8.1.2', 0],
    ['below GA, under pnpm', pnpmLine, '8.1.0-ea.0', '~8.1.0', '8.1.2', '~8.1.0', '~8.1.2', 1],
    [
      'naming its peers exactly, under pnpm',
      pnpmLine,
      '8.0.0-rc.28',
      '8.0.0-rc.28',
      '8.0.0-rc.37',
      '8.0.0-rc.28',
      '8.0.0-rc.37',
      0,
    ],
    [
      'naming its peers exactly, under npm',
      npmLine,
      '8.0.0-rc.28',
      '8.0.0-rc.28',
      '8.0.0-rc.37',
      '8.0.0-rc.28',
      '8.0.0-rc.37',
      1,
    ],
  ])(
    'in a new project, writes the toolchain, the framework and prisma with one kind of range itself, beside a database package %s',
    async (_case, lineFor, facadeVersion, peerRange, cliVersion, pinned, line, installRuns) => {
      cliAndFacadeAt(facadeVersion, peerRange, cliVersion);
      packageManagerWrites(lineFor);

      const run = await harness(undefined, cliVersion).run(scaffoldArgv(), { cwd: projectDir });

      expect({
        exitCode: run.exitCode,
        toolchain: listed('dependencies', '@prisma/orm-toolchain'),
        framework: listed('dependencies', '@prisma/orm-framework'),
        line: cliLine(),
        cliAdds: cliCalls().map((call) => askedCli(call.args)),
        installRuns: plainInstalls().length,
        devDeps: run.presented?.data,
        warnings: cliWarnings(run),
        advice: JSON.stringify(run.presented?.presentation.next).includes('prisma@'),
      }).toMatchObject({
        exitCode: 0,
        toolchain: pinned,
        framework: pinned,
        line,
        cliAdds: [cliVersion],
        installRuns,
        devDeps: { packagesInstalled: { devDeps: [`prisma@${line}`, '@types/node'] } },
        warnings: [],
        advice: false,
      });
    },
    timeouts.coldTransformImport,
  );

  it(
    'writes a pre-release prisma with the kind of range of the toolchain and the framework',
    async () => {
      cliAndFacadeAt('8.1.0-ea.0', '~8.1.0', '8.2.0-ea.3');
      packageManagerWrites(pnpmLine);

      const run = await harness(undefined, '8.2.0-ea.3').run(scaffoldArgv(), { cwd: projectDir });

      expect({ exitCode: run.exitCode, line: cliLine(), warnings: cliWarnings(run) }).toEqual({
        exitCode: 0,
        line: '~8.2.0-ea.3',
        warnings: [],
      });
    },
    timeouts.coldTransformImport,
  );

  it(
    'fails at exit 2 when installing package.json as written fails, with the lines already written',
    async () => {
      cliAndFacadeAt('8.1.0-ea.0', '~8.1.0', '8.1.2');
      packageManagerWrites(pnpmLine);
      const writeLines = onRun;
      onRun = (args) =>
        args[0] === 'install' ? { exitCode: 1, stderr: 'ENOTFOUND registry' } : writeLines(args);

      const run = await harness('pnpm', '8.1.2').run([...scaffoldArgv(), '--json'], {
        cwd: projectDir,
      });

      expect({
        exitCode: run.exitCode,
        envelope: run.envelope,
        line: cliLine(),
        toolchain: listed('dependencies', '@prisma/orm-toolchain'),
        installCwd: plainInstalls().map((call) => call.cwd),
      }).toMatchObject({
        exitCode: 2,
        envelope: {
          ok: false,
          error: {
            code: 'CLI.INIT_INSTALL_FAILED',
            why: expect.stringContaining('package.json already holds the lines init wrote'),
            nextActions: expect.arrayContaining([
              expect.objectContaining({ command: 'pnpm install --no-frozen-lockfile' }),
            ]),
            meta: {
              linesWritten: {
                '@prisma/orm-postgres': '~8.1.0-ea.0',
                '@prisma/orm-toolchain': '~8.1.0',
                '@prisma/orm-framework': '~8.1.0',
                prisma: '~8.1.2',
              },
            },
          },
        },
        line: '~8.1.2',
        toolchain: '~8.1.0',
        installCwd: [projectDir],
      });
      expect(emit).not.toHaveBeenCalled();
    },
    timeouts.coldTransformImport,
  );

  it(
    'keeps the dependencies range of a facade the project already lists, whatever its peer range says',
    async () => {
      writeFileSync(
        join(projectDir, 'package.json'),
        `${JSON.stringify({
          name: 'app',
          dependencies: { '@prisma/orm-postgres': '~8.1.0' },
          peerDependencies: { '@prisma/orm-postgres': '^8.1.0' },
        })}\n`,
        'utf-8',
      );
      cliAndFacadeAt('8.1.0', '~8.1.0', '8.1.2');
      packageManagerWrites(pnpmLine);

      const run = await harness(undefined, '8.1.2').run(scaffoldArgv(), { cwd: projectDir });

      expect({
        exitCode: run.exitCode,
        facade: listed('dependencies', '@prisma/orm-postgres'),
        peer: listed('peerDependencies', '@prisma/orm-postgres'),
        reported: run.presented?.data,
      }).toMatchObject({
        exitCode: 0,
        facade: '~8.1.0',
        peer: '^8.1.0',
        reported: {
          packagesInstalled: { deps: expect.arrayContaining(['@prisma/orm-postgres@~8.1.0']) },
        },
      });
    },
    timeouts.coldTransformImport,
  );

  it(
    'writes no dependencies line for a facade the project lists only as a peer',
    async () => {
      writeFileSync(
        join(projectDir, 'package.json'),
        `${JSON.stringify({ name: 'app', peerDependencies: { '@prisma/orm-postgres': '^8.1.0' } })}\n`,
        'utf-8',
      );
      cliAndFacadeAt('8.1.0', '~8.1.0', '8.1.2');
      packageManagerWrites(pnpmLine);

      const run = await harness(undefined, '8.1.2').run(scaffoldArgv(), { cwd: projectDir });

      expect({
        exitCode: run.exitCode,
        facade: listed('dependencies', '@prisma/orm-postgres'),
        peer: listed('peerDependencies', '@prisma/orm-postgres'),
      }).toEqual({ exitCode: 0, facade: undefined, peer: '^8.1.0' });
    },
    timeouts.coldTransformImport,
  );

  it(
    'does not claim the lines are written when the failed install changed one of them',
    async () => {
      cliAndFacadeAt('8.1.0-ea.0', '~8.1.0', '8.1.2');
      packageManagerWrites(pnpmLine);
      const writeLines = onRun;
      onRun = (args) => {
        if (args[0] !== 'install') return writeLines(args);
        const manifest = readManifest();
        writeFileSync(
          join(projectDir, 'package.json'),
          `${JSON.stringify({ ...manifest, devDependencies: { prisma: '^8.1.2' } })}\n`,
          'utf-8',
        );
        return { exitCode: 1, stderr: 'postinstall failed' };
      };

      const run = await harness('pnpm', '8.1.2').run([...scaffoldArgv(), '--json'], {
        cwd: projectDir,
      });
      const error = run.envelope?.ok === false ? run.envelope.error : undefined;

      expect({
        code: error?.code,
        claims: error?.why?.includes('package.json already holds'),
        linesWritten: JSON.stringify(error?.meta ?? {}).includes('linesWritten'),
      }).toEqual({ code: 'CLI.INIT_INSTALL_FAILED', claims: false, linesWritten: false });
    },
    timeouts.coldTransformImport,
  );

  it(
    'does not claim the lines are written when a failed install changed prisma in one of the two fields that list it',
    async () => {
      listsBefore({ prisma: '8.0.4' });
      cliAndFacadeAt('8.1.0-ea.0', '~8.1.0', '8.1.2');
      packageManagerWrites(pnpmLine);
      const writeLines = onRun;
      onRun = (args) => {
        if (args[0] !== 'install') return writeLines(args);
        const manifest = readManifest();
        writeFileSync(
          join(projectDir, 'package.json'),
          `${JSON.stringify({ ...manifest, devDependencies: { prisma: '^8.1.2' } })}\n`,
          'utf-8',
        );
        return { exitCode: 1, stderr: 'postinstall failed' };
      };

      const run = await harness('pnpm', '8.1.2').run([...scaffoldArgv(), '--json'], {
        cwd: projectDir,
      });
      const error = run.envelope?.ok === false ? run.envelope.error : undefined;

      expect({
        runtimeLine: listed('dependencies', 'prisma'),
        code: error?.code,
        claims: error?.why?.includes('package.json already holds'),
        linesWritten: JSON.stringify(error?.meta ?? {}).includes('linesWritten'),
      }).toEqual({
        runtimeLine: '~8.1.2',
        code: 'CLI.INIT_INSTALL_FAILED',
        claims: false,
        linesWritten: false,
      });
    },
    timeouts.coldTransformImport,
  );

  it(
    'reports no prisma entry when the toolchain and framework lines do not decide it and package.json lists none',
    async () => {
      listsBefore({
        '@prisma/orm-postgres': '^8.1.0',
        '@prisma/orm-toolchain': 'catalog:',
        '@prisma/orm-framework': '^8.1.0',
      });
      cliAndFacadeAt('8.1.0', '~8.1.0', '8.1.2');
      packageManagerWrites(pnpmLine);
      const writeLines = onRun;
      onRun = (args) => {
        writeLines(args);
        const manifest = readManifest();
        const { prisma: _dropped, ...devDependencies } = {
          ...(manifest['devDependencies'] as Record<string, string>),
        };
        writeFileSync(
          join(projectDir, 'package.json'),
          `${JSON.stringify({ ...manifest, devDependencies })}\n`,
          'utf-8',
        );
        return undefined;
      };

      const run = await harness(undefined, '8.1.2').run(scaffoldArgv(), { cwd: projectDir });

      expect({
        exitCode: run.exitCode,
        line: cliLine(),
        devDeps: run.presented?.data,
      }).toMatchObject({
        exitCode: 0,
        line: undefined,
        devDeps: { packagesInstalled: { devDeps: ['@types/node'] } },
      });
    },
    timeouts.coldTransformImport,
  );

  describe('in an application that uses Prisma Composer', () => {
    const composerWarnings = (run: Parameters<typeof initWarnings>[0]) =>
      initWarningDiagnostics(run).filter(({ code }) => code.startsWith('CLI.INIT_COMPOSER_'));

    function composerProject(): void {
      listsBefore({
        '@prisma/composer-prisma-cloud': '0.43.0',
        '@prisma/orm-extension-pgvector': '^8.1.0',
      });
      cliAndFacadeAt('8.1.0', '~8.1.0', '8.1.2');
      installedAt('@prisma/orm-extension-pgvector', '8.1.0');
      installedAt('@prisma/composer-prisma-cloud', '0.43.0');
    }

    it.each([
      ['pnpm', pnpmLine],
      ['npm', npmLine],
    ])(
      'writes every Prisma line exactly itself under %s, installs once, and reports the lines written',
      async (_case, lineFor) => {
        composerProject();
        packageManagerWrites(lineFor);

        const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

        expect({
          exitCode: run.exitCode,
          lines: [
            '@prisma/orm-postgres',
            '@prisma/orm-toolchain',
            '@prisma/orm-framework',
            '@prisma/orm-extension-pgvector',
            '@prisma/composer-prisma-cloud',
          ].map((name) => listed('dependencies', name)),
          prisma: cliLine(),
          installRuns: plainInstalls().length,
          output: run.presented?.data,
          warnings: composerWarnings(run),
        }).toMatchObject({
          exitCode: 0,
          lines: ['8.1.0', '8.1.0', '8.1.0', '8.1.0', '0.43.0'],
          prisma: '8.1.2',
          installRuns: 1,
          output: {
            packagesInstalled: {
              deps: expect.arrayContaining([
                '@prisma/orm-postgres@8.1.0',
                '@prisma/orm-toolchain@8.1.0',
                '@prisma/orm-extension-pgvector@8.1.0',
              ]),
              devDeps: ['prisma@8.1.2', '@types/node'],
              requiredPeers: expect.arrayContaining([
                expect.objectContaining({ name: '@prisma/orm-toolchain', version: '8.1.0' }),
                expect.objectContaining({ name: '@prisma/orm-framework', version: '8.1.0' }),
              ]),
            },
          },
          warnings: [],
        });
      },
      timeouts.coldTransformImport,
    );

    it(
      'accepts a Composer range in prisma that the installed Composer satisfies',
      async () => {
        composerProject();
        installedAt('prisma', '8.1.2', {
          dependencies: {
            '@prisma/cli-engine': '0.1.1',
            '@prisma/composer-prisma-cloud': '^0.43.0',
          },
        });
        packageManagerWrites(pnpmLine);

        const run = await harness(undefined, '8.1.2').run(scaffoldArgv(), { cwd: projectDir });

        expect(composerWarnings(run)).toEqual([]);
      },
      timeouts.coldTransformImport,
    );

    it(
      'writes a Composer line listed with a range exactly, at its installed version',
      async () => {
        composerProject();
        const manifest = readManifest();
        writeFileSync(
          join(projectDir, 'package.json'),
          `${JSON.stringify({
            ...manifest,
            dependencies: {
              ...(manifest['dependencies'] as Record<string, string>),
              '@prisma/composer-prisma-cloud': '^0.43.0',
            },
          })}\n`,
          'utf-8',
        );
        packageManagerWrites(pnpmLine);

        const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

        expect({
          exitCode: run.exitCode,
          composer: listed('dependencies', '@prisma/composer-prisma-cloud'),
          output: run.presented?.data,
          warnings: composerWarnings(run),
        }).toMatchObject({
          exitCode: 0,
          composer: '0.43.0',
          output: {
            packagesInstalled: {
              deps: expect.arrayContaining(['@prisma/composer-prisma-cloud@0.43.0']),
            },
          },
          warnings: [],
        });
      },
      timeouts.coldTransformImport,
    );

    it(
      'pins a Composer package listed in devDependencies there, exactly',
      async () => {
        composerProject();
        const manifest = readManifest();
        writeFileSync(
          join(projectDir, 'package.json'),
          `${JSON.stringify({
            ...manifest,
            devDependencies: { '@prisma/composer-cli': '^0.43.0' },
          })}\n`,
          'utf-8',
        );
        installedAt('@prisma/composer-cli', '0.43.0');
        packageManagerWrites(pnpmLine);

        const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

        expect({
          exitCode: run.exitCode,
          dev: listed('devDependencies', '@prisma/composer-cli'),
          runtime: listed('dependencies', '@prisma/composer-cli'),
        }).toEqual({
          exitCode: 0,
          dev: '0.43.0',
          runtime: undefined,
        });
      },
      timeouts.coldTransformImport,
    );

    it(
      'leaves a peer it left at another version as it is',
      async () => {
        composerProject();
        const manifest = readManifest();
        writeFileSync(
          join(projectDir, 'package.json'),
          `${JSON.stringify({
            ...manifest,
            dependencies: {
              ...(manifest['dependencies'] as Record<string, string>),
              '@prisma/orm-framework': '8.0.4',
            },
          })}\n`,
          'utf-8',
        );
        packageManagerWrites(pnpmLine);

        const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

        expect({
          exitCode: run.exitCode,
          framework: listed('dependencies', '@prisma/orm-framework'),
          pinned: calls.some((call) => call.args.includes('@prisma/orm-framework@8.1.0')),
        }).toEqual({ exitCode: 0, framework: '8.0.4', pinned: false });
      },
      timeouts.coldTransformImport,
    );

    it(
      'warns about a listed Prisma package whose installed version it cannot read',
      async () => {
        composerProject();
        const manifest = readManifest();
        writeFileSync(
          join(projectDir, 'package.json'),
          `${JSON.stringify({
            ...manifest,
            dependencies: {
              ...(manifest['dependencies'] as Record<string, string>),
              '@prisma/orm-extension-unread': '^8.1.0',
            },
          })}\n`,
          'utf-8',
        );
        packageManagerWrites(pnpmLine);

        const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

        expect({
          line: listed('dependencies', '@prisma/orm-extension-unread'),
          warnings: composerWarnings(run),
        }).toEqual({
          line: '^8.1.0',
          warnings: [
            {
              code: 'CLI.INIT_COMPOSER_LINE_UNREAD',
              summary:
                'init could not read the installed version of @prisma/orm-extension-unread, so it left its line in package.json as it is. This project uses Prisma Composer, so list @prisma/orm-extension-unread at an exact version: the one installed, or the one your Composer version names.',
            },
          ],
        });
      },
      timeouts.coldTransformImport,
    );

    it(
      'warns when prisma asks for a Composer range the installed Composer does not satisfy',
      async () => {
        composerProject();
        installedAt('prisma', '8.1.2', {
          dependencies: {
            '@prisma/cli-engine': '0.1.1',
            '@prisma/composer-prisma-cloud': '^0.44.0',
          },
        });
        packageManagerWrites(pnpmLine);

        const run = await harness(undefined, '8.1.2').run(scaffoldArgv(), { cwd: projectDir });

        expect(composerWarnings(run)).toEqual([
          {
            code: 'CLI.INIT_COMPOSER_VERSION_MISMATCH',
            summary: expect.stringContaining(
              'prisma 8.1.2 carries @prisma/composer-prisma-cloud ^0.44.0, but package.json lists @prisma/composer-prisma-cloud at 0.43.0',
            ),
          },
        ]);
      },
      timeouts.coldTransformImport,
    );

    it(
      'warns when the installed prisma carries another Composer version than the project lists',
      async () => {
        composerProject();
        installedAt('prisma', '8.1.2', {
          dependencies: {
            '@prisma/cli-engine': '0.1.1',
            '@prisma/composer-prisma-cloud': '0.44.0',
          },
        });
        packageManagerWrites(pnpmLine);

        const run = await harness(undefined, '8.1.2').run(scaffoldArgv(), { cwd: projectDir });

        expect(composerWarnings(run)).toEqual([
          {
            code: 'CLI.INIT_COMPOSER_VERSION_MISMATCH',
            summary:
              'prisma 8.1.2 carries @prisma/composer-prisma-cloud 0.44.0, but package.json lists @prisma/composer-prisma-cloud at 0.43.0. Update Composer and prisma together, so that prisma carries the Composer version the project lists.',
          },
        ]);
      },
      timeouts.coldTransformImport,
    );
  });

  it(
    'writes a caret on prisma beside a kept facade whose toolchain and framework lines have carets',
    async () => {
      listsBefore({
        '@prisma/orm-postgres': '^8.1.0',
        '@prisma/orm-toolchain': '^8.1.0',
        '@prisma/orm-framework': '^8.1.0',
      });
      cliAndFacadeAt('8.1.0', '~8.1.0', '8.1.2');
      packageManagerWrites(pnpmLine);

      const run = await harness(undefined, '8.1.2').run(scaffoldArgv(), { cwd: projectDir });

      expect({ exitCode: run.exitCode, line: cliLine(), warnings: cliWarnings(run) }).toEqual({
        exitCode: 0,
        line: '^8.1.2',
        warnings: [],
      });
    },
    timeouts.coldTransformImport,
  );

  it.each([
    [
      'a toolchain at a caret beside a framework at a tilde',
      '^8.1.0',
      '~8.1.0',
      '^8.1.0 and ~8.1.0',
    ],
    ['a toolchain on a catalog line', 'catalog:', '^8.1.0', 'catalog: and ^8.1.0'],
  ])(
    'leaves the prisma line as written and says what to write, for %s',
    async (_case, toolchain, framework, named) => {
      listsBefore({
        '@prisma/orm-postgres': '^8.1.0',
        '@prisma/orm-toolchain': toolchain,
        '@prisma/orm-framework': framework,
      });
      cliAndFacadeAt('8.1.0', '~8.1.0', '8.1.2');
      packageManagerWrites(pnpmLine);

      const run = await harness(undefined, '8.1.2').run(scaffoldArgv(), { cwd: projectDir });

      expect({
        exitCode: run.exitCode,
        cliInstalls: cliCalls().length,
        line: cliLine(),
        warnings: cliWarnings(run),
      }).toEqual({
        exitCode: 0,
        cliInstalls: 1,
        line: '8.1.2',
        warnings: [expect.stringContaining(`they are listed at ${named}`)],
      });
    },
    timeouts.coldTransformImport,
  );

  it(
    'replaces a prisma line the project listed before init with the line it writes',
    async () => {
      writeFileSync(
        join(projectDir, 'package.json'),
        `${JSON.stringify({ name: 'app', devDependencies: { prisma: '8.0.4' } })}\n`,
        'utf-8',
      );
      cliAndFacadeAt('8.1.0-ea.0', '~8.1.0', '8.1.2');
      packageManagerWrites(pnpmLine);

      const run = await harness(undefined, '8.1.2').run(scaffoldArgv(), { cwd: projectDir });

      expect({ exitCode: run.exitCode, line: cliLine() }).toEqual({ exitCode: 0, line: '~8.1.2' });
    },
    timeouts.coldTransformImport,
  );

  it(
    'installs no engine, since the installed prisma package brings the one it runs on',
    async () => {
      installedAt('prisma', '8.0.0-rc.4', { dependencies: { '@prisma/cli-engine': '0.1.1' } });

      const run = await harness(undefined, '8.0.0-rc.4').run(scaffoldArgv(), { cwd: projectDir });

      expect({ exitCode: run.exitCode, calls: calls.map((call) => call.args) }).toEqual({
        exitCode: 0,
        calls: [
          ['add', '@prisma/orm-postgres', 'dotenv', 'pg'],
          ['add', '-D', 'prisma@8.0.0-rc.4', '@types/node'],
        ],
      });
      expect(JSON.stringify(initWarnings(run))).not.toContain('cli-engine');
    },
    timeouts.coldTransformImport,
  );

  it(
    'keeps the engine line of a project that already lists it, and says the line can go',
    async () => {
      writeFileSync(
        join(projectDir, 'package.json'),
        `${JSON.stringify({ name: 'app', devDependencies: { '@prisma/cli-engine': '0.9.0' } })}\n`,
        'utf-8',
      );

      const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

      const manifest: { readonly devDependencies?: Record<string, string> } = JSON.parse(
        readFileSync(join(projectDir, 'package.json'), 'utf-8'),
      );
      expect({
        exitCode: run.exitCode,
        engine: engineCall(),
        line: manifest.devDependencies?.['@prisma/cli-engine'],
      }).toEqual({ exitCode: 0, engine: undefined, line: '0.9.0' });
      expect(initWarnings(run)).toEqual(
        expect.arrayContaining([
          "package.json lists @prisma/cli-engine. The prisma package already brings it, at the version it runs on, so you can remove that line unless the project's own code imports @prisma/cli-engine.",
        ]),
      );
    },
    timeouts.coldTransformImport,
  );

  it(
    'adds the runtime and development dependencies through the capability, then emits',
    async () => {
      packageManagerWrites(pnpmLine);
      const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

      expect(run.exitCode).toBe(0);
      expect(calls).toEqual([
        {
          file: expect.any(String),
          args: ['add', '@prisma/orm-postgres', 'dotenv', 'pg'],
          cwd: projectDir,
        },
        {
          file: expect.any(String),
          args: ['add', '-D', `prisma@${RUNNING_CLI}`, '@types/node'],
          cwd: projectDir,
        },
      ]);
      expect(emit).toHaveBeenCalledWith({ cwd: projectDir });
      expect(run.presented?.data).toMatchObject({
        packagesInstalled: {
          status: 'installed',
          deps: ['@prisma/orm-postgres', 'dotenv', 'pg'],
          devDeps: [`prisma@${RUNNING_CLI}`, '@types/node'],
        },
        contractEmitted: true,
      });
      expect(run.spawns).toEqual([]);
    },
    timeouts.coldTransformImport,
  );

  it(
    'announces each package-manager run as a step',
    async () => {
      const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

      expect(run.events).toContainEqual(
        expect.objectContaining({
          kind: 'step-started',
          step: expect.stringContaining('add @prisma/orm-postgres dotenv'),
        }),
      );
    },
    timeouts.coldTransformImport,
  );

  it(
    'fails at exit 2 with the install failure as its error',
    async () => {
      script = [{ exitCode: 1, stderr: 'ENOTFOUND registry.npmjs.org' }];

      const run = await harness().run([...scaffoldArgv(), '--json'], { cwd: projectDir });

      expect(run.exitCode).toBe(2);
      expect(run.envelope).toMatchObject({
        ok: false,
        exitCode: 2,
        error: { code: 'CLI.INIT_INSTALL_FAILED', severity: 'error' },
      });
      expect(emit).not.toHaveBeenCalled();
      expect(skillCalls()).toEqual([]);
    },
    timeouts.coldTransformImport,
  );

  it(
    'fails at exit 2, naming the files on disk, when an install after the scaffold fails',
    async () => {
      script = [
        { exitCode: 0, stderr: '' },
        { exitCode: 1, stderr: 'ENOTFOUND registry.npmjs.org' },
      ];

      const run = await harness().run([...scaffoldArgv(), '--json'], { cwd: projectDir });

      expect(run.exitCode).toBe(2);
      expect(calls.map((call) => call.args)).toEqual([
        ['add', '@prisma/orm-postgres', 'dotenv', 'pg'],
        ['add', '-D', `prisma@${RUNNING_CLI}`, '@types/node'],
      ]);
      expect(run.envelope).toMatchObject({
        error: {
          code: 'CLI.INIT_INSTALL_FAILED',
          meta: {
            filesWritten: expect.arrayContaining([
              'prisma.config.ts',
              'src/prisma/contract.prisma',
            ]),
            filesDeleted: [],
            filesRenamed: [],
          },
        },
      });
      expect(emit).not.toHaveBeenCalled();
    },
    timeouts.coldTransformImport,
  );

  it(
    'fails at exit 2, naming the files on disk, when the contract emit fails after a good install',
    async () => {
      emit.mockRejectedValue(new Error('contract source is not readable'));
      packageManagerWrites(pnpmLine);

      const run = await harness().run([...scaffoldArgv(), '--json'], { cwd: projectDir });

      expect(run.exitCode).toBe(2);
      expect(run.envelope).toMatchObject({
        ok: false,
        exitCode: 2,
        error: { code: 'CLI.INIT_EMIT_FAILED', severity: 'error' },
      });
      expect(run.envelope).toMatchObject({
        error: {
          meta: {
            filesWritten: expect.arrayContaining(['prisma.config.ts']),
            filesDeleted: [],
            filesRenamed: [],
            packagesInstalled: {
              deps: ['@prisma/orm-postgres', 'dotenv', 'pg'],
              devDeps: [`prisma@${RUNNING_CLI}`, '@types/node'],
            },
            cause: expect.stringContaining('contract source is not readable'),
          },
        },
      });
      expect(skillCalls()).toEqual([]);
    },
    timeouts.coldTransformImport,
  );

  it(
    'runs no skills command — the family-level `prisma init` owns skills setup',
    async () => {
      const run = await harness().run([...scaffoldArgv(), '--json'], { cwd: projectDir });

      expect(run.exitCode).toBe(0);
      expect(skillCalls()).toEqual([]);
      expect(calls).toHaveLength(2);
      expect(JSON.stringify(run.presented?.data)).not.toContain('skills sync');
    },
    timeouts.coldTransformImport,
  );

  it(
    'runs a failed pnpm install once and reports it, whatever pnpm said',
    async () => {
      script = [{ exitCode: 1, stderr: PNPM_WORKSPACE_LEAK }];

      const run = await harness('pnpm').run([...scaffoldArgv(), '--json'], { cwd: projectDir });

      expect(run.exitCode).toBe(2);
      expect(run.envelope).toMatchObject({
        error: { code: 'CLI.INIT_INSTALL_FAILED' },
      });
      expect(calls.map((call) => `${call.file} ${call.args.join(' ')}`)).toEqual([
        'pnpm add @prisma/orm-postgres dotenv pg',
      ]);
    },
    timeouts.coldTransformImport,
  );

  it(
    'installs the driver the Mongo package declares as a peer dependency',
    async () => {
      const run = await harness().run(
        ['orm', 'init', '--target', 'mongodb', '--authoring', 'psl'],
        { cwd: projectDir },
      );

      expect(run.exitCode).toBe(0);
      expect(calls[0]).toEqual({
        file: expect.any(String),
        args: ['add', '@prisma/orm-mongo', 'dotenv', 'mongodb'],
        cwd: projectDir,
      });
      expect(calls.filter((call) => call.args.includes('mongodb'))).toHaveLength(1);
      expect(run.presented?.data).toMatchObject({
        packagesInstalled: { deps: ['@prisma/orm-mongo', 'dotenv', 'mongodb'] },
      });
    },
    timeouts.coldTransformImport,
  );

  it(
    'installs the driver the Postgres package declares as a peer dependency',
    async () => {
      const run = await harness().run(
        ['orm', 'init', '--target', 'postgres', '--authoring', 'psl'],
        {
          cwd: projectDir,
        },
      );

      expect(run.exitCode).toBe(0);
      expect(calls[0]).toEqual({
        file: expect.any(String),
        args: ['add', '@prisma/orm-postgres', 'dotenv', 'pg'],
        cwd: projectDir,
      });
    },
    timeouts.coldTransformImport,
  );

  it(
    'leaves out of the first install what the project already declares, and installs it later',
    async () => {
      writeFileSync(
        join(projectDir, 'package.json'),
        `${JSON.stringify({
          name: 'app',
          devDependencies: { dotenv: '^16.0.0' },
          peerDependencies: { pg: '^8.20.0' },
        })}\n`,
        'utf-8',
      );

      const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

      expect(run.exitCode).toBe(0);
      expect(calls.map((call) => call.args)).toEqual([
        ['add', '@prisma/orm-postgres'],
        ['add', 'dotenv', 'pg'],
        ['add', '-D', `prisma@${RUNNING_CLI}`, '@types/node'],
      ]);
      expect(run.presented?.data).toMatchObject({
        packagesInstalled: { deps: ['@prisma/orm-postgres', 'dotenv', 'pg'] },
      });
    },
    timeouts.coldTransformImport,
  );

  describe('--skip-install', () => {
    it(
      'installs nothing and emits nothing',
      async () => {
        const run = await harness().run(scaffoldArgv('--skip-install'), {
          cwd: projectDir,
        });

        expect(run.exitCode).toBe(0);
        expect(calls).toEqual([]);
        expect(emit).not.toHaveBeenCalled();
        expect(run.presented?.data).toMatchObject({
          packagesInstalled: { status: 'skipped', deps: [], devDeps: [] },
          contractEmitted: false,
        });
        expect(run.presented?.presentation.next).toContainEqual(
          expect.objectContaining({ kind: 'run-command', command: 'prisma contract emit' }),
        );
      },
      timeouts.coldTransformImport,
    );

    it(
      'tells the user to install prisma and leaves the engine to it',
      async () => {
        const run = await harness().run(scaffoldArgv('--skip-install', '--json'), {
          cwd: projectDir,
        });

        const advice = JSON.stringify(run.presented?.presentation.next);
        expect({
          prisma: advice.includes(`prisma@${RUNNING_CLI}`),
          engine: advice.includes('cli-engine'),
        }).toEqual({ prisma: true, engine: false });
      },
      timeouts.coldTransformImport,
    );
  });

  describe('on the Prisma 7 path', () => {
    const PRISMA7_SCHEMA =
      'datasource db {\n  provider = "postgresql"\n}\nmodel User {\n  id String @id\n}\n';

    function writePrisma7Project(manifest: Record<string, unknown>): void {
      mkdirSync(join(projectDir, 'prisma'), { recursive: true });
      writeFileSync(join(projectDir, 'prisma/schema.prisma'), PRISMA7_SCHEMA, 'utf-8');
      writeFileSync(join(projectDir, 'package.json'), `${JSON.stringify(manifest)}\n`, 'utf-8');
    }

    function prisma7Argv(): string[] {
      return [
        'orm',
        'init',
        '--from-prisma7-schema',
        'prisma/schema.prisma',
        '--confirm',
        basename(projectDir),
      ];
    }

    it(
      'installs the facade for the check first, then @prisma/client@7, @prisma/prisma7, and the running prisma',
      async () => {
        writePrisma7Project({
          name: 'app',
          devDependencies: { prisma: '^7.4.0' },
          dependencies: { '@prisma/client': '^6.0.0' },
        });

        const run = await harness().run(prisma7Argv(), { cwd: projectDir });

        expect(run.exitCode).toBe(0);
        expect(calls.map((call) => call.args)).toEqual([
          ['add', '@prisma/orm-postgres', 'dotenv', 'pg'],
          ['add', '@prisma/client@7'],
          ['add', '-D', `prisma@${RUNNING_CLI}`, '@types/node', '@prisma/prisma7@7'],
        ]);
      },
      timeouts.coldTransformImport,
    );

    it(
      'leaves a declared dotenv out of the check install and installs it with the rest',
      async () => {
        writePrisma7Project({
          name: 'app',
          devDependencies: { prisma: '^7.4.0' },
          dependencies: { '@prisma/client': '^7.4.0', dotenv: '^16.0.0' },
        });

        const run = await harness().run(prisma7Argv(), { cwd: projectDir });

        expect(run.exitCode).toBe(0);
        expect(calls[0]?.args).toEqual(['add', '@prisma/orm-postgres', 'pg']);
        expect(calls[1]?.args).toEqual(['add', 'dotenv']);
        expect(calls[2]?.args).toContain('@prisma/prisma7@7');
      },
      timeouts.coldTransformImport,
    );

    it(
      'leaves @prisma/client alone when it is already on the Prisma 7 line',
      async () => {
        writePrisma7Project({
          name: 'app',
          devDependencies: { prisma: '^7.4.0' },
          dependencies: { '@prisma/client': '^7.4.0' },
        });

        const run = await harness().run(prisma7Argv(), { cwd: projectDir });

        expect(run.exitCode).toBe(0);
        expect(calls[0]?.args).toEqual(['add', '@prisma/orm-postgres', 'dotenv', 'pg']);
        expect(calls[1]?.args).toContain('@prisma/prisma7@7');
      },
      timeouts.coldTransformImport,
    );

    it.each([
      ['never declared @prisma/client', {}],
      ['declares @prisma/client through the workspace', { '@prisma/client': 'workspace:*' }],
    ])(
      'does not add @prisma/client when the project %s',
      async (_case, dependencies) => {
        writePrisma7Project({
          name: 'app',
          devDependencies: { prisma: '^7.4.0' },
          dependencies,
        });

        const run = await harness().run(prisma7Argv(), { cwd: projectDir });

        expect(run.exitCode).toBe(0);
        expect(calls[0]?.args).toEqual(['add', '@prisma/orm-postgres', 'dotenv', 'pg']);
        expect(calls[1]?.args).toContain('@prisma/prisma7@7');
      },
      timeouts.coldTransformImport,
    );

    it(
      'installs only the usual packages when @prisma/prisma7 is already declared',
      async () => {
        writePrisma7Project({
          name: 'app',
          devDependencies: { prisma: '^8.0.0', '@prisma/prisma7': '^7.10.0' },
        });

        const run = await harness().run(prisma7Argv().slice(0, 4), { cwd: projectDir });

        expect(run.exitCode).toBe(0);
        expect(calls.map((call) => call.args)).toEqual([
          ['add', '@prisma/orm-postgres', 'dotenv', 'pg'],
          ['add', '-D', `prisma@${RUNNING_CLI}`, '@types/node'],
        ]);
      },
      timeouts.coldTransformImport,
    );
  });

  describe('a host with no package-manager runner', () => {
    it(
      'reports the install failure rather than pretending it installed',
      async () => {
        const run = await createTestCli({ commands, groups }).run([...scaffoldArgv(), '--json'], {
          cwd: projectDir,
        });

        expect(run.exitCode).toBe(2);
        expect(run.envelope).toMatchObject({
          error: { code: 'CLI.INIT_INSTALL_FAILED' },
        });
      },
      timeouts.coldTransformImport,
    );
  });
});
