import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import type { PackageManagerId } from '@prisma/cli-engine';
import { createTestCli } from '@prisma/cli-engine/testing';
import { timeouts } from '@repo/test-utils';
import { dirname, join } from 'pathe';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InitContribution } from '../../src/commands/init/init-contribution';
import { BIN_COMMANDS, BIN_GROUPS } from '../../src/orm/cli';
import { createInitCommand } from '../../src/orm/init';
import {
  type AskPnpm,
  type BuildScriptSettingLocation,
  createLocateBuildScriptSetting,
  type LocateBuildScriptSetting,
} from '../../src/orm/init-pnpm-build-script';
import { RELEASE_VERSIONS } from '../../src/orm/release-versions';
import { initWarningDiagnostics } from '../helpers/init-warnings';
import { declareAddedPackages } from '../utils/fake-package-manager';
import { noRegistryLookup, noRegistryPeersLookup } from '../utils/registry-keywords';

vi.mock('node:child_process', { spy: true });
// Test files share loaded modules, so an earlier one may have loaded this module without the mock.
vi.resetModules();
const { exec } = await import('node:child_process');
const { askPnpm } = await import('../../src/orm/init-pnpm-build-script');
afterAll(() => vi.resetModules());

const SETTINGS = 'pnpm-workspace.yaml';
const SKIPPED = 'allowBuilds:\n  esbuild: false\n';
const NOTE = 'CLI.INIT_PNPM_BUILD_SCRIPT_SKIPPED';

let root: string;
let projectDir: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'orm-init-pnpm-'));
  projectDir = join(root, 'apps/shop');
  mkdirSync(projectDir, { recursive: true });
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

function write(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, 'utf-8');
}

function settingsIn(dir: string): string | undefined {
  const path = join(dir, SETTINGS);
  return existsSync(path) ? readFileSync(path, 'utf-8') : undefined;
}

/** A pnpm at `version` that prints `rootModules` for a member of a workspace, or says the project is in none. */
function pnpmAt(version: string | undefined, rootModules?: string) {
  const ask: AskPnpm = async (query) => (query === 'pnpm --version' ? version : rootModules);
  return createLocateBuildScriptSetting(ask)(projectDir, new AbortController().signal);
}

describe('the file pnpm reads its build script settings from', () => {
  const fileIn = (dir: string) => ({ kind: 'file', path: join(dir, SETTINGS) });

  it.each(['11.0.0', '12.30.1'])(
    'is in the project outside a workspace, on pnpm %s',
    async (version) => {
      expect(await pnpmAt(version)).toEqual(fileIn(projectDir));
    },
  );

  it.each(['9.15.9', '10.27.0'])('is not needed on pnpm %s', async (version) => {
    write(join(projectDir, SETTINGS), 'packages:\n  - .\n');
    expect(await pnpmAt(version)).toEqual({ kind: 'not-needed' });
  });

  it.each([undefined, 'command not found'])('is unknown when pnpm answers %s', async (version) => {
    expect(await pnpmAt(version)).toEqual({ kind: 'unanswered' });
  });

  it.each(['node_modules', 'vendor/mods'])(
    'is at the root of the workspace of a member whose packages are in %s',
    async (modulesDir) => {
      write(join(root, SETTINGS), 'packages:\n  - apps/*\n');
      expect(await pnpmAt('12.30.1', join(root, modulesDir))).toEqual(fileIn(root));
    },
  );

  it('is in the project below a workspace it is not a member of', async () => {
    write(join(root, SETTINGS), 'packages:\n  - libs/*\n');
    expect(await pnpmAt('12.30.1')).toEqual(fileIn(projectDir));
  });

  it('is the file above when pnpm cannot read that file', async () => {
    write(join(root, SETTINGS), 'packages: [oops\n');
    expect(await pnpmAt('12.30.1')).toEqual(fileIn(root));
  });
});

function pnpmOnPath(script: string): void {
  const bin = join(root, 'bin');
  write(join(bin, 'pnpm'), `#!/bin/sh\n${script}\n`);
  chmodSync(join(bin, 'pnpm'), 0o755);
  vi.stubEnv('PATH', `${bin}:${process.env['PATH']}`);
}

describe('askPnpm', () => {
  const ask = () => askPnpm('pnpm --version', projectDir, new AbortController().signal);

  afterEach(() => {
    vi.mocked(exec).mockClear();
  });

  it('reads the last line pnpm prints', async () => {
    pnpmOnPath('echo "a notice"; echo "12.30.1"');
    expect(await ask()).toBe('12.30.1');
  });

  it('has no answer when pnpm fails', async () => {
    pnpmOnPath('echo "12.30.1"; exit 1');
    expect(await ask()).toBeUndefined();
  });

  it('has no answer when there is no pnpm', async () => {
    vi.stubEnv('PATH', join(root, 'nothing-here'));
    expect(await ask()).toBeUndefined();
  });

  it('goes through the shell, which Windows needs to find pnpm.cmd', async () => {
    pnpmOnPath('echo "12.30.1"');
    await ask();
    expect(vi.mocked(exec).mock.calls.map(([command]) => command)).toEqual(['pnpm --version']);
  });
});

const contribution: InitContribution = {
  label: 'PostgreSQL',
  configModule: '@prisma/orm-postgres/config',
  peerPackages: [],
  authoringModes: ['psl'],
  contractSample: () => '',
  starterContract: () => 'model User {\n  id Int @id\n}\n',
  databaseFile: () => 'export {};\n',
  envExample: () => 'DATABASE_URL=\n',
  quickReference: () => '# Prisma\n',
};

describe('orm init under pnpm 11 and later', () => {
  let settingsAtInstall: (string | undefined)[];
  let failInstall: number | undefined;

  beforeEach(() => {
    settingsAtInstall = [];
    failInstall = undefined;
    write(join(projectDir, 'package.json'), `${JSON.stringify({ name: 'shop' })}\n`);
    write(
      join(projectDir, 'node_modules/@prisma/orm-postgres/package.json'),
      JSON.stringify({ name: '@prisma/orm-postgres', version: '8.0.0-rc.29' }),
    );
  });

  function init(
    extra: readonly string[] = [],
    {
      settingsDir = projectDir,
      settingsFile = { kind: 'file', path: join(settingsDir, SETTINGS) },
      locate = async () => settingsFile,
      packageManager = 'pnpm',
      abort = new AbortController().signal,
    }: {
      settingsDir?: string;
      settingsFile?: BuildScriptSettingLocation;
      locate?: LocateBuildScriptSetting;
      abort?: AbortSignal;
      packageManager?: PackageManagerId;
    } = {},
  ) {
    return createTestCli({
      commands: {
        ...BIN_COMMANDS,
        'orm init': createInitCommand({
          emitScaffoldedContract: vi.fn().mockResolvedValue(undefined),
          importFromProject: async () => ({ kind: 'loaded', module: { default: contribution } }),
          locateBuildScriptSetting: locate,
          lookUpRegistryKeywords: noRegistryLookup,
          lookUpRegistryPeers: noRegistryPeersLookup,
          releaseVersions: RELEASE_VERSIONS,
        }),
      },
      groups: BIN_GROUPS,
      version: '8.0.0-rc.45',
      packageManager,
      packageManagerRunner: async (request) => {
        settingsAtInstall.push(settingsIn(settingsDir));
        if (settingsAtInstall.length === failInstall) return { exitCode: 1, stderr: 'ENOTFOUND' };
        declareAddedPackages(request);
        return { exitCode: 0, stderr: '' };
      },
    }).run(
      ['orm', 'init', '--target', 'postgres', '--authoring', 'psl', '--yes', '--json', ...extra],
      {
        cwd: projectDir,
        env: { npm_config_user_agent: `${packageManager}/12.30.1` },
        abort,
      },
    );
  }

  type Run = Awaited<ReturnType<typeof init>>;
  const notes = (run: Run) =>
    (run.envelope?.diagnostics ?? []).filter(({ code }) => code === NOTE).length;
  const pnpmWarnings = (run: Run) =>
    initWarningDiagnostics(run).filter(({ code }) => code.startsWith('CLI.INIT_PNPM_'));
  const filesWritten = (run: Run): readonly string[] => {
    const envelope = run.envelope;
    if (envelope === undefined) return [];
    const source = envelope.ok ? envelope.result : envelope.error.meta;
    return (source as { filesWritten: readonly string[] }).filesWritten;
  };

  it(
    'skips the script before its first install, and lists the file',
    async () => {
      const run = await init();

      expect(run.exitCode).toBe(0);
      expect(settingsAtInstall.length).toBeGreaterThan(1);
      expect(new Set(settingsAtInstall)).toEqual(new Set([SKIPPED]));
      expect(filesWritten(run)[0]).toBe(SETTINGS);
      expect(notes(run)).toBe(1);
    },
    timeouts.coldTransformImport,
  );

  it(
    'skips it under --skip-install',
    async () => {
      const run = await init(['--skip-install']);

      expect(run.exitCode).toBe(0);
      expect(settingsAtInstall).toEqual([]);
      expect(settingsIn(projectDir)).toBe(SKIPPED);
      expect(filesWritten(run)).toContain(SETTINGS);
      expect(notes(run)).toBe(1);
    },
    timeouts.coldTransformImport,
  );

  it(
    'edits the workspace root of a member',
    async () => {
      write(join(root, SETTINGS), '# ours\npackages:\n- apps/*\n');

      const run = await init([], { settingsDir: root });

      expect(settingsIn(root)).toBe(`# ours\npackages:\n- apps/*\n${SKIPPED}`);
      expect(settingsIn(projectDir)).toBeUndefined();
      expect(filesWritten(run)[0]).toBe(`../../${SETTINGS}`);
    },
    timeouts.coldTransformImport,
  );

  it(
    'leaves a decision the project made',
    async () => {
      write(join(projectDir, SETTINGS), 'allowBuilds:\n  esbuild: true\n');

      const run = await init();

      expect(settingsIn(projectDir)).toBe('allowBuilds:\n  esbuild: true\n');
      expect(filesWritten(run)).not.toContain(SETTINGS);
      expect(notes(run)).toBe(0);
    },
    timeouts.coldTransformImport,
  );

  it.each([
    {
      name: 'a decision for some versions only',
      extra: [],
      settings: 'allowBuilds:\n  esbuild@0.25.11 || 0.27.2: true\n',
      code: 'CLI.INIT_PNPM_BUILD_SCRIPT_UNDECIDED',
      says: 'only for `esbuild@0.25.11 || 0.27.2`',
    },
    {
      name: 'a decision for some versions only, under --skip-install',
      extra: ['--skip-install'],
      settings: 'allowBuilds:\n  esbuild@0.25.11 || 0.27.2: true\n',
      code: 'CLI.INIT_PNPM_BUILD_SCRIPT_UNDECIDED',
      says: 'only for `esbuild@0.25.11 || 0.27.2`',
    },
    {
      name: 'an allowBuilds other values share',
      extra: [],
      settings: 'x: &a\n  sharp: true\nallowBuilds: *a\n',
      code: 'CLI.INIT_PNPM_BUILD_SCRIPT_UNDECIDED',
      says: 'not an alias, with `esbuild: false` in it',
    },
  ])(
    'carries on with one warning about $name',
    async ({ extra, settings, code, says }) => {
      write(join(projectDir, SETTINGS), settings);

      const run = await init(extra);

      expect(run.exitCode).toBe(0);
      expect(settingsIn(projectDir)).toBe(settings);
      expect(pnpmWarnings(run)).toEqual([{ code, summary: expect.stringContaining(says) }]);
    },
    timeouts.coldTransformImport,
  );

  it(
    'says what to add when pnpm did not answer and the install then fails',
    async () => {
      failInstall = 1;

      const run = await init([], { settingsFile: { kind: 'unanswered' } });

      expect(run.envelope).toMatchObject({
        ok: false,
        error: { code: 'CLI.INIT_INSTALL_FAILED' },
      });
      expect(settingsIn(projectDir)).toBeUndefined();
      expect(pnpmWarnings(run)).toEqual([
        {
          code: 'CLI.INIT_PNPM_BUILD_SCRIPT_UNDECIDED',
          summary: expect.stringContaining('add `esbuild: false` under `allowBuilds`'),
        },
      ]);
    },
    timeouts.coldTransformImport,
  );

  it(
    'writes nothing under another package manager',
    async () => {
      const run = await init([], { packageManager: 'npm' });

      expect(run.exitCode).toBe(0);
      expect(settingsIn(projectDir)).toBeUndefined();
    },
    timeouts.coldTransformImport,
  );

  it.each([
    { name: 'installing', extra: [] },
    { name: '--skip-install', extra: ['--skip-install'] },
  ])(
    'stops on a file it cannot parse, with the project untouched and the earlier warnings kept: $name',
    async ({ extra }) => {
      write(join(projectDir, SETTINGS), 'allowBuilds: [oops\n');
      write(
        join(projectDir, 'prisma/schema.prisma'),
        'datasource db {\n  provider = "mongodb"\n}\n',
      );

      const run = await init(extra);

      expect(run.envelope).toMatchObject({
        ok: false,
        error: { code: 'CLI.INIT_INVALID_PNPM_WORKSPACE', meta: { path: SETTINGS } },
      });
      expect(initWarningDiagnostics(run).map(({ code }) => code)).toEqual([
        'CLI.INIT_PRISMA6_CLI_BROKEN',
      ]);
      expect(run.exitCode).toBe(2);
      expect(settingsIn(projectDir)).toBe('allowBuilds: [oops\n');
      expect(settingsAtInstall).toEqual([]);
      expect(existsSync(join(projectDir, 'prisma.config.ts'))).toBe(false);
    },
    timeouts.coldTransformImport,
  );

  it.each([
    { question: '--version', extra: [] },
    { question: '--version', extra: ['--skip-install'] },
    { question: 'root', extra: [] },
    { question: 'root', extra: ['--skip-install'] },
  ])(
    'writes nothing when cancelled while pnpm answers $question $extra',
    async ({ question, extra }) => {
      write(join(root, SETTINGS), 'packages:\n  - apps/*\n');
      const asked = join(root, 'asked');
      pnpmOnPath(
        `if [ "$1" = ${question} ]; then touch '${asked}'; exec sleep 2; fi\necho 12.30.1`,
      );
      const before = readdirSync(projectDir, { recursive: true });
      const controller = new AbortController();
      const cancelOnceAsked = vi
        .waitUntil(() => existsSync(asked), { timeout: timeouts.default, interval: 10 })
        .then(() => controller.abort());

      const run = await init(extra, {
        locate: createLocateBuildScriptSetting(askPnpm),
        abort: controller.signal,
      });
      await cancelOnceAsked;

      expect(run.exitCode).toBe(130);
      expect(settingsAtInstall).toEqual([]);
      expect(settingsIn(root)).toBe('packages:\n  - apps/*\n');
      expect(readdirSync(projectDir, { recursive: true })).toEqual(before);
    },
    timeouts.coldTransformImport,
  );

  it.each([
    {
      name: 'a tsconfig.json it cannot parse',
      extra: [],
      arrange: () => write(join(projectDir, 'tsconfig.json'), '{ "compilerOptions": '),
      code: 'CLI.INIT_INVALID_TSCONFIG',
    },
    {
      name: 'a scaffold file it cannot write',
      extra: [],
      arrange: () => mkdirSync(join(projectDir, '.env.example')),
      code: 'CLI.INIT_WRITE_FAILED',
    },
    {
      name: 'an ordinary file system error',
      extra: [],
      arrange: () => mkdirSync(join(projectDir, 'tsconfig.json')),
      code: 'CLI.UNEXPECTED',
    },
    {
      name: 'a file system error while it writes the version lines after the install',
      extra: [],
      arrange: () => {
        write(
          join(projectDir, 'package.json'),
          JSON.stringify({ name: 'app', dependencies: { '@prisma/composer': '1.0.0' } }),
        );
        mkdirSync(join(projectDir, `package.json.${process.pid}.tmp`));
      },
      code: 'CLI.UNEXPECTED',
    },
    {
      name: 'a failed --strict-probe',
      extra: ['--probe-db', '--strict-probe'],
      arrange: () => {},
      code: 'CLI.INIT_PROBE_FAILED',
    },
  ])(
    'still reports the setting when it stops on $name',
    async ({ extra, arrange, code }) => {
      arrange();

      const run = await init(extra);

      expect(run.envelope).toMatchObject({ ok: false, error: { code } });
      expect(run.exitCode).toBe(2);
      expect(settingsIn(projectDir)).toBe(SKIPPED);
      expect(notes(run)).toBe(1);
    },
    timeouts.coldTransformImport,
  );

  it(
    'fails when the file cannot be written',
    async () => {
      mkdirSync(join(root, 'blocked'));
      writeFileSync(join(root, 'blocked/file'), '');

      const run = await init([], { settingsDir: join(root, 'blocked/file') });

      expect(run.envelope).toMatchObject({
        ok: false,
        error: { code: 'CLI.INIT_WRITE_FAILED', meta: { filesWritten: [] } },
      });
      expect(settingsAtInstall).toEqual([]);
    },
    timeouts.coldTransformImport,
  );

  it.each([
    { name: 'first', failing: 1, next: /Run `prisma orm init` again/, scaffolded: false },
    { name: 'later', failing: 2, next: /Emit the contract/, scaffolded: true },
  ])(
    'lists the file when the $name install fails',
    async ({ failing, next, scaffolded }) => {
      rmSync(join(projectDir, 'package.json'));
      failInstall = failing;

      const run = await init();

      expect(run.envelope).toMatchObject({
        ok: false,
        error: {
          code: 'CLI.INIT_INSTALL_FAILED',
          nextActions: expect.arrayContaining([
            expect.objectContaining({ label: expect.stringMatching(next) }),
          ]),
        },
      });
      expect(filesWritten(run)[0]).toBe(SETTINGS);
      expect(filesWritten(run).length > 1).toBe(scaffolded);
      expect(notes(run)).toBe(1);
    },
    timeouts.coldTransformImport,
  );
});
