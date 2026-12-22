import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import type { PackageManagerId, PackageManagerRunner } from '@prisma/cli-engine';
import { createTestCli } from '@prisma/cli-engine/testing';
import { timeouts } from '@repo/test-utils';
import { dirname, join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InitContribution } from '../../src/commands/init/init-contribution';
import { BIN_COMMANDS, BIN_GROUPS } from '../../src/orm/cli';
import { createInitCommand } from '../../src/orm/init';
import { createFindPnpmSettingsFile } from '../../src/orm/pnpm-settings';
import { RELEASE_VERSIONS } from '../../src/orm/release-versions';
import { declareAddedPackages } from '../utils/fake-package-manager';
import { noRegistryLookup, noRegistryPeersLookup } from '../utils/registry-keywords';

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

/** A pnpm at `version` for which the project belongs to the workspace at `workspaceRoot`, or to none. */
function pnpmAt(version: string, workspaceRoot?: string) {
  const asked: string[] = [];
  const runner: PackageManagerRunner = async ({ args, onOutput }) => {
    asked.push(args.join(' '));
    if (args[0] === '--version') {
      onOutput('data', `${version}\n`);
      return { exitCode: 0, stderr: '' };
    }
    if (workspaceRoot === undefined) return { exitCode: 1, stderr: 'not in a workspace' };
    onOutput('data', `${workspaceRoot}/node_modules\n`);
    return { exitCode: 0, stderr: '' };
  };
  return { asked, find: createFindPnpmSettingsFile(runner) };
}

describe('the file pnpm reads its build script settings from', () => {
  const find = (pnpm: ReturnType<typeof pnpmAt>) =>
    pnpm.find(projectDir, new AbortController().signal);

  it.each(['11.0.0', '12.30.1'])('is in the project outside a workspace, on pnpm %s', async (v) => {
    expect(await find(pnpmAt(v))).toBe(join(projectDir, SETTINGS));
  });

  it.each(['9.15.9', '10.27.0', 'command not found'])(
    'is none on a pnpm that answers %s',
    async (version) => {
      write(join(projectDir, SETTINGS), 'packages:\n  - .\n');
      expect(await find(pnpmAt(version))).toBeUndefined();
    },
  );

  it('is none when pnpm cannot run', async () => {
    const lookup = createFindPnpmSettingsFile(async () => ({ exitCode: 1, stderr: 'ENOENT' }));
    expect(await lookup(projectDir, new AbortController().signal)).toBeUndefined();
  });

  it('is at the root of the workspace the project is a member of', async () => {
    write(join(root, SETTINGS), 'packages:\n  - apps/*\n');
    expect(await find(pnpmAt('12.30.1', root))).toBe(join(root, SETTINGS));
  });

  it('is in the project below a workspace it is not a member of', async () => {
    write(join(root, SETTINGS), 'packages:\n  - libs/*\n');
    expect(await find(pnpmAt('12.30.1'))).toBe(join(projectDir, SETTINGS));
  });

  it('is the file above when pnpm cannot read that file', async () => {
    write(join(root, SETTINGS), 'packages: [oops\n');
    expect(await find(pnpmAt('12.30.1'))).toBe(join(root, SETTINGS));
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
      packageManager = 'pnpm',
    }: { settingsDir?: string; packageManager?: PackageManagerId } = {},
  ) {
    return createTestCli({
      commands: {
        ...BIN_COMMANDS,
        'orm init': createInitCommand({
          emitScaffoldedContract: vi.fn().mockResolvedValue(undefined),
          importFromProject: async () => ({ kind: 'loaded', module: { default: contribution } }),
          findPnpmSettingsFile: async () => join(settingsDir, SETTINGS),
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
      },
    );
  }

  type Run = Awaited<ReturnType<typeof init>>;
  const notes = (run: Run) =>
    (run.envelope?.diagnostics ?? []).filter(({ code }) => code === NOTE).length;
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
    'stops on a file it cannot parse, with the project untouched: $name',
    async ({ extra }) => {
      write(join(projectDir, SETTINGS), 'allowBuilds: [oops\n');

      const run = await init(extra);

      expect(run.envelope).toMatchObject({
        ok: false,
        error: { code: 'CLI.INIT_INVALID_PNPM_WORKSPACE', meta: { path: SETTINGS } },
      });
      expect(run.exitCode).toBe(2);
      expect(settingsIn(projectDir)).toBe('allowBuilds: [oops\n');
      expect(settingsAtInstall).toEqual([]);
      expect(existsSync(join(projectDir, 'prisma.config.ts'))).toBe(false);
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
