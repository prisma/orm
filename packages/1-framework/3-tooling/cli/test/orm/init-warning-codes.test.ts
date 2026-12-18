import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createTestCli } from '@prisma/cli-engine/testing';
import { timeouts } from '@repo/test-utils';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BIN_COMMANDS, BIN_GROUPS } from '../../src/orm/cli';
import { INIT_NOTE_CODES, INIT_WARNING_CODES } from '../../src/orm/init-warnings';
import { initWarningDiagnostics } from '../helpers/init-warnings';
import { createTestProjectDir } from '../utils/test-project-dir';

let projectDir: string;

beforeEach(() => {
  projectDir = createTestProjectDir('orm-init-warning-codes');
});

afterEach(() => {
  rmSync(projectDir, { recursive: true, force: true });
});

function harness() {
  return createTestCli({ commands: BIN_COMMANDS, groups: BIN_GROUPS, version: '8.0.0-rc.45' });
}

const SCAFFOLD_ARGV = [
  'orm',
  'init',
  '--target',
  'postgres',
  '--authoring',
  'psl',
  '--skip-install',
  '--json',
] as const;

function writeProjectFile(relative: string, content: string): void {
  mkdirSync(join(projectDir, relative, '..'), { recursive: true });
  writeFileSync(join(projectDir, relative), content, 'utf-8');
}

describe('init warning codes', () => {
  it('are distinct, and none is a code every warning or note used to share', () => {
    const codes: readonly string[] = [...INIT_WARNING_CODES, ...INIT_NOTE_CODES];
    expect({
      distinct: new Set(codes).size === codes.length,
      shared: codes.filter((code) => code === 'CLI.INIT_WARNING' || code === 'CLI.INIT_NOTE'),
      outsideInit: codes.filter((code) => !code.startsWith('CLI.INIT_')),
    }).toEqual({ distinct: true, shared: [], outsideInit: [] });
  });

  it('each have an entry in the error reference', () => {
    const reference = readFileSync(
      join(import.meta.dirname, '../../../../../../docs/reference/error-reference.md'),
      'utf-8',
    );
    const headings = new Set(reference.split('\n').filter((line) => line.startsWith('### ')));

    expect(
      [...INIT_WARNING_CODES, ...INIT_NOTE_CODES].filter((code) => !headings.has(`### ${code}`)),
    ).toEqual([]);
  });

  it(
    'name each warning a scaffold of an existing project raises',
    async () => {
      writeProjectFile(
        'package.json',
        JSON.stringify({
          name: 'app',
          dependencies: { express: '5.0.0' },
          devDependencies: { '@prisma/cli-engine': '0.9.0' },
          scripts: { 'contract:emit': './scripts/custom-emit.sh' },
        }),
      );
      writeProjectFile('.env', 'DATABASE_URL=postgres://localhost/app\n');
      writeProjectFile('.env.example', 'DATABASE_URL=\n');
      writeProjectFile('README.md', '# mine\n');
      writeProjectFile('src/index.ts', 'export {}\n');

      const run = await harness().run([...SCAFFOLD_ARGV, '--write-env'], { cwd: projectDir });

      expect(run.exitCode).toBe(0);
      expect(initWarningDiagnostics(run)).toEqual([
        {
          code: 'CLI.INIT_ENV_EXAMPLE_REPLACED',
          summary: expect.stringContaining('.env.example already existed'),
        },
        { code: 'CLI.INIT_ENV_FILE_KEPT', summary: expect.stringContaining('.env already exists') },
        {
          code: 'CLI.INIT_PROVIDED_BY_CLI_LISTED',
          summary: expect.stringContaining('package.json lists @prisma/cli-engine'),
        },
        {
          code: 'CLI.INIT_SCRIPT_KEPT',
          summary: expect.stringContaining('already has a "contract:emit" script'),
        },
        {
          code: 'CLI.INIT_MODULE_TYPE_KEPT',
          summary: expect.stringContaining('package.json declares no "type"'),
        },
        {
          code: 'CLI.INIT_README_KEPT',
          summary: expect.stringContaining('README.md already exists'),
        },
      ]);
    },
    timeouts.coldTransformImport,
  );

  it(
    'name the package.json init created',
    async () => {
      const run = await harness().run([...SCAFFOLD_ARGV], { cwd: projectDir });

      expect(initWarningDiagnostics(run)).toEqual([
        {
          code: 'CLI.INIT_MANIFEST_CREATED',
          summary: expect.stringContaining('No package.json found'),
        },
      ]);
    },
    timeouts.coldTransformImport,
  );

  it(
    'name the Prisma 6 CLI a starter run breaks',
    async () => {
      writeProjectFile(
        'package.json',
        JSON.stringify({ name: 'app', type: 'module', devDependencies: { prisma: '6.19.3' } }),
      );
      writeProjectFile(
        'prisma/schema.prisma',
        'datasource db {\n  provider = "mongodb"\n  url      = env("DATABASE_URL")\n}\n',
      );

      const run = await harness().run([...SCAFFOLD_ARGV], { cwd: projectDir });

      expect(initWarningDiagnostics(run)).toEqual([
        {
          code: 'CLI.INIT_PRISMA6_CLI_BROKEN',
          summary: expect.stringContaining('replaces the Prisma 6 CLI with the Prisma 8 CLI'),
        },
      ]);
    },
    timeouts.coldTransformImport,
  );

  describe('on a refusal', () => {
    const schema = (provider: string) =>
      `datasource db {\n  provider = "${provider}"\n  url      = env("DATABASE_URL")\n}\n`;

    it(
      'carries the warnings init held until its inputs resolved',
      async () => {
        writeProjectFile('package.json', JSON.stringify({ name: 'app', type: 'module' }));
        writeProjectFile('prisma/schema.prisma', schema('sqlite'));
        writeProjectFile('prisma7.config.ts', "import 'a-package-that-is-not-installed';\n");

        const run = await harness().run(
          [
            'orm',
            'init',
            '--from-prisma7-schema',
            'prisma/schema.prisma',
            '--skip-install',
            '--json',
          ],
          { cwd: projectDir },
        );

        expect({
          code: run.envelope?.ok === false ? run.envelope.error.code : undefined,
          warnings: initWarningDiagnostics(run).map(({ code }) => code),
        }).toEqual({
          code: 'CLI.INIT_PRISMA7_PROVIDER_UNSUPPORTED',
          warnings: ['CLI.INIT_PRISMA7_CONFIG_UNREADABLE'],
        });
      },
      timeouts.coldTransformImport,
    );

    it(
      "leaves out a held warning with the refusal's own code",
      async () => {
        writeProjectFile('package.json', JSON.stringify({ name: 'app', type: 'module' }));
        writeProjectFile('prisma/schema.prisma', schema('postgresql'));
        writeProjectFile('prisma.config.ts', "import 'a-package-that-is-not-installed';\n");

        const run = await harness().run(
          [
            'orm',
            'init',
            '--from-prisma7-schema',
            'prisma/schema.prisma',
            '--skip-install',
            '--json',
          ],
          { cwd: projectDir },
        );

        expect({
          code: run.envelope?.ok === false ? run.envelope.error.code : undefined,
          warnings: initWarningDiagnostics(run).map(({ code }) => code),
        }).toEqual({ code: 'CLI.INIT_PRISMA7_CONFIG_UNREADABLE', warnings: [] });
      },
      timeouts.coldTransformImport,
    );
  });
});
