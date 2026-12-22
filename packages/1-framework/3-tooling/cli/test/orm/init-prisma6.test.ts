import { existsSync, readFileSync, rmSync } from 'node:fs';
import type { PackageManagerRunner } from '@prisma/cli-engine';
import { createTestCli } from '@prisma/cli-engine/testing';
import { timeouts } from '@repo/test-utils';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BIN_COMMANDS, BIN_GROUPS } from '../../src/orm/cli';
import type { InitWarning } from '../../src/orm/init-warnings';
import { initWarnings } from '../helpers/init-warnings';
import { MONGODB } from '../utils/listed-drivers';
import { createTestProjectDir } from '../utils/test-project-dir';
import {
  flags,
  projectFiles,
  resolveInputs,
  scriptedPrompt,
  stubCheck,
} from './init-prisma7-fixtures';

let projectDir: string;
let installs: number;

beforeEach(() => {
  projectDir = createTestProjectDir('orm-init-prisma6');
  installs = 0;
});

afterEach(() => {
  rmSync(projectDir, { recursive: true, force: true });
});

const { write, writeManifest } = projectFiles(() => projectDir);

const PRISMA6_SCHEMA = [
  'datasource db {',
  '  provider = "mongodb"',
  '  url      = env("MONGO_URL")',
  '}',
  '',
  'model User {',
  '  id    String @id @default(auto()) @map("_id") @db.ObjectId',
  '  email String @unique',
  '}',
  '',
].join('\n');

const PRISMA6_MANIFEST = {
  name: 'p6-shop',
  dependencies: { '@prisma/client': '^6.19.0' },
  devDependencies: { prisma: '^6.19.0' },
};

const PRISMA_CONFIG = [
  "import 'dotenv/config';",
  "import { definePrismaConfig } from 'prisma/config';",
  "import { defineConfig as ormConfig, prisma6Schema } from '@prisma/orm-mongo/config';",
  '',
  'export default definePrismaConfig({',
  '  orm: ormConfig({',
  "    contract: prisma6Schema('prisma/schema.prisma'),",
  "    db: { connection: process.env['MONGO_URL']! },",
  '  }),',
  '});',
  '',
].join('\n');

const PRISMA6_CONFIG = [
  "import 'dotenv/config';",
  "import { defineConfig } from 'prisma6/config';",
  '',
  "export default defineConfig({ schema: 'prisma/schema.prisma' });",
  '',
].join('\n');

function writePrisma6Project(): void {
  writeManifest(PRISMA6_MANIFEST);
  write('prisma/schema.prisma', PRISMA6_SCHEMA);
}

async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error('Expected init to stop');
    },
    (error: unknown) => error,
  );
}

describe(
  'init in a Prisma 6 MongoDB project',
  () => {
    it('stops before changing anything and prints the prisma6Schema setup', async () => {
      writePrisma6Project();
      const { prompt, calls } = scriptedPrompt();

      const error = await rejectionOf(
        resolveInputs({ cwd: projectDir, flags: flags(), prompt, packageManager: 'pnpm' }),
      );

      expect(error).toMatchObject({
        code: 'CLI.INIT_PRISMA6_SCHEMA_FOUND',
        message: 'Prisma 6 MongoDB schema found',
        why: 'prisma/schema.prisma is a Prisma 6 MongoDB schema. Prisma 8 can read it as its contract source through prisma6Schema while Prisma 6 keeps running the app, but init does not set that up: both CLIs are published as `prisma`, and the Prisma 6 CLI also reads prisma.config.ts. Nothing was changed. Follow the steps below. Passing --target and --authoring instead sets up a Prisma 8 starter in this same project, which breaks the Prisma 6 CLI: it writes prisma.config.ts, so every Prisma 6 command fails until Prisma 6 gets its own config file, and its install step replaces the Prisma 6 CLI with the Prisma 8 CLI.',
        nextActions: [
          {
            kind: 'edit-file',
            label:
              'In package.json, keep the Prisma 6 CLI under another name: replace the "prisma" dev dependency with "prisma6": "npm:prisma@^6.19.0", add the script "prisma6": "node node_modules/prisma6/build/index.js --config prisma6.config.ts", and run every Prisma 6 command through it, as in `pnpm prisma6 db push` and `pnpm prisma6 generate`.',
          },
          {
            kind: 'edit-file',
            label: `In package.json, add the script "postinstall": ${JSON.stringify(
              "node -e \"if (require('fs').existsSync('node_modules/prisma6')) require('child_process').execSync('pnpm prisma6 generate', { stdio: 'inherit' })\"",
            )}, so that every install generates the Prisma 6 client, which @prisma/client no longer does once the Prisma 6 CLI is not named prisma. If package.json already has a "postinstall", add this command to it with && instead.`,
          },
          {
            kind: 'edit-file',
            label: `Write prisma6.config.ts for the Prisma 6 CLI:\n${PRISMA6_CONFIG.trimEnd()}`,
          },
          {
            kind: 'run-command',
            label: 'Install the Prisma 8 packages',
            command: `pnpm add @prisma/orm-mongo dotenv "${MONGODB}"`,
          },
          {
            kind: 'run-command',
            label: 'Install the Prisma 8 CLI, which now takes the name prisma',
            command: 'pnpm add -D prisma@8.0.0-rc.45',
          },
          {
            kind: 'edit-file',
            label: `Write prisma.config.ts for Prisma 8:\n${PRISMA_CONFIG.trimEnd()}`,
          },
          {
            kind: 'run-command',
            label: 'Read the Prisma 6 schema into a contract',
            command: 'prisma contract emit',
          },
          {
            kind: 'run-command',
            label: 'Sign the database the Prisma 6 app uses',
            command: 'prisma db sign',
          },
        ],
        meta: {
          schemaPath: 'prisma/schema.prisma',
          prismaConfig: PRISMA_CONFIG,
          prisma6Config: PRISMA6_CONFIG,
        },
      });
      expect(JSON.stringify(error)).not.toContain('prisma7');
      expect(calls).toEqual([]);
    });

    it('stops the same way for --from-prisma7-schema, before installing anything to check it', async () => {
      writePrisma6Project();
      const { prompt } = scriptedPrompt();
      const check = stubCheck();

      const error = await rejectionOf(
        resolveInputs({
          cwd: projectDir,
          flags: flags({ fromPrisma7Schema: 'prisma/schema.prisma' }),
          prompt,
          checkPrisma7Source: check,
          packageManager: 'npm',
        }),
      );

      expect(error).toMatchObject({ code: 'CLI.INIT_PRISMA6_SCHEMA_FOUND' });
      expect(check.requests).toEqual([]);
    });

    it('names the Prisma ORM peer packages of the facade in the install command', async () => {
      writePrisma6Project();
      const { prompt } = scriptedPrompt();
      const asked: string[] = [];

      const error = await rejectionOf(
        resolveInputs({
          cwd: projectDir,
          flags: flags(),
          prompt,
          packageManager: 'pnpm',
          requiredPeersFor: async (packageName) => {
            asked.push(packageName);
            return {
              facade: `${packageName}@8.1.0`,
              packages: [
                {
                  name: '@prisma/orm-framework',
                  line: '8.1.0',
                  requirement: '8.1.0',
                  outcome: 'to-install',
                },
              ],
              unread: [],
              warnings: [],
            };
          },
        }),
      );

      expect(asked).toEqual(['@prisma/orm-mongo']);
      expect(error).toMatchObject({
        nextActions: expect.arrayContaining([
          {
            kind: 'run-command',
            label: 'Install the Prisma 8 packages',
            command: `pnpm add @prisma/orm-mongo@8.1.0 @prisma/orm-framework@8.1.0 dotenv "${MONGODB}"`,
          },
        ]),
      });
    });

    it('names the driver at the range of the facade on disk', async () => {
      writePrisma6Project();
      write(
        'node_modules/@prisma/orm-mongo/package.json',
        JSON.stringify({
          name: '@prisma/orm-mongo',
          version: '8.0.0',
          peerDependencies: { mongodb: '^6.0.0' },
        }),
      );
      const { prompt } = scriptedPrompt();

      const error = await rejectionOf(
        resolveInputs({ cwd: projectDir, flags: flags(), prompt, packageManager: 'pnpm' }),
      );

      expect(error).toMatchObject({
        nextActions: expect.arrayContaining([
          expect.objectContaining({
            command: 'pnpm add @prisma/orm-mongo dotenv "mongodb@^6.0.0"',
          }),
        ]),
      });
    });

    it('warns that the packages it could not read must be added too', async () => {
      writePrisma6Project();
      const { prompt } = scriptedPrompt();
      const warnings: InitWarning[] = [];

      const error = await rejectionOf(
        resolveInputs({
          cwd: projectDir,
          flags: flags(),
          prompt,
          packageManager: 'pnpm',
          warn: (warning) => warnings.push(warning),
          requiredPeersFor: async (packageName) => ({
            facade: packageName,
            packages: [],
            unread: [packageName],
            warnings: [],
          }),
        }),
      );

      expect({ error, warnings }).toMatchObject({
        error: {
          nextActions: expect.arrayContaining([
            expect.objectContaining({ command: `pnpm add @prisma/orm-mongo dotenv "${MONGODB}"` }),
          ]),
        },
        warnings: [
          {
            code: 'CLI.INIT_REQUIRED_PEERS_UNREAD',
            summary:
              'init could not read the peer dependencies of @prisma/orm-mongo from the registry, so the install command below leaves out the packages it needs as required peers. After installing @prisma/orm-mongo, add each package its package.json lists under peerDependencies, at the range listed there.',
          },
        ],
      });
    });

    it('prints the warnings the list of required peers carries', async () => {
      writePrisma6Project();
      const { prompt } = scriptedPrompt();
      const warnings: InitWarning[] = [];
      const carried: InitWarning = {
        code: 'CLI.INIT_REQUIRED_PEER_INSTALLED_AT_ANOTHER_VERSION',
        summary: '@prisma/orm-framework is installed at 8.0.0',
      };

      await rejectionOf(
        resolveInputs({
          cwd: projectDir,
          flags: flags(),
          prompt,
          packageManager: 'pnpm',
          warn: (warning) => warnings.push(warning),
          requiredPeersFor: async (packageName) => ({
            facade: packageName,
            packages: [],
            unread: [],
            warnings: [carried],
          }),
        }),
      );

      expect(warnings).toEqual([carried]);
    });

    it('finds a Prisma 6 schema that package.json names', async () => {
      writeManifest({ ...PRISMA6_MANIFEST, prisma: { schema: 'db/schema.prisma' } });
      write('db/schema.prisma', PRISMA6_SCHEMA);
      const { prompt } = scriptedPrompt();

      const error = await rejectionOf(
        resolveInputs({ cwd: projectDir, flags: flags(), prompt, packageManager: 'pnpm' }),
      );

      expect(error).toMatchObject({
        code: 'CLI.INIT_PRISMA6_SCHEMA_FOUND',
        meta: { schemaPath: 'db/schema.prisma' },
      });
    });

    it('aliases the Prisma 6 line when the project declares no Prisma 6 CLI', async () => {
      writeManifest({ name: 'p6-shop', dependencies: { '@prisma/client': '^6.19.0' } });
      write('prisma/schema.prisma', PRISMA6_SCHEMA);
      const { prompt } = scriptedPrompt();

      const error = await rejectionOf(
        resolveInputs({ cwd: projectDir, flags: flags(), prompt, packageManager: 'pnpm' }),
      );

      expect(error).toMatchObject({
        code: 'CLI.INIT_PRISMA6_SCHEMA_FOUND',
        nextActions: expect.arrayContaining([
          {
            kind: 'edit-file',
            label:
              'In package.json, install the Prisma 6 CLI under another name: add the dev dependency "prisma6": "npm:prisma@6", add the script "prisma6": "node node_modules/prisma6/build/index.js --config prisma6.config.ts", and run every Prisma 6 command through it, as in `pnpm prisma6 db push` and `pnpm prisma6 generate`.',
          },
        ]),
      });
    });

    it('finds a multi-file Prisma 6 schema in the prisma/schema folder', async () => {
      writeManifest(PRISMA6_MANIFEST);
      const [datasource, models] = PRISMA6_SCHEMA.split('model User');
      write('prisma/schema/schema.prisma', datasource ?? '');
      write('prisma/schema/user.prisma', `model User${models ?? ''}`);
      const { prompt } = scriptedPrompt();

      const error = await rejectionOf(
        resolveInputs({ cwd: projectDir, flags: flags(), prompt, packageManager: 'pnpm' }),
      );

      expect(error).toMatchObject({
        code: 'CLI.INIT_PRISMA6_SCHEMA_FOUND',
        meta: { schemaPath: 'prisma/schema' },
      });
    });

    it('warns a starter run about a Prisma 6 schema that package.json names', async () => {
      writeManifest({ ...PRISMA6_MANIFEST, prisma: { schema: 'db/schema.prisma' } });
      write('db/schema.prisma', PRISMA6_SCHEMA);
      const { prompt } = scriptedPrompt();
      const warnings: InitWarning[] = [];

      await resolveInputs({
        cwd: projectDir,
        flags: flags({
          target: 'mongodb',
          authoring: 'psl',
          schemaPath: 'src/prisma/contract.prisma',
        }),
        prompt,
        packageManager: 'pnpm',
        warn: (warning) => warnings.push(warning),
      });

      expect(warnings).toEqual([
        {
          code: 'CLI.INIT_PRISMA6_CLI_BROKEN',
          summary: expect.stringMatching(/^db\/schema\.prisma is a Prisma 6 MongoDB schema/),
        },
      ]);
    });

    it('tells npm users to pass the command after --', async () => {
      writePrisma6Project();
      const { prompt } = scriptedPrompt();

      const error = await rejectionOf(
        resolveInputs({ cwd: projectDir, flags: flags(), prompt, packageManager: 'npm' }),
      );

      expect(error).toMatchObject({
        nextActions: expect.arrayContaining([
          expect.objectContaining({
            label: expect.stringContaining(
              'as in `npm run prisma6 -- db push` and `npm run prisma6 -- generate`',
            ),
          }),
          expect.objectContaining({
            label: expect.stringContaining(
              "execSync('npm run prisma6 -- generate', { stdio: 'inherit' })",
            ),
          }),
        ]),
      });
    });

    it('asks for the project’s own Prisma 6 config to be renamed rather than written', async () => {
      writePrisma6Project();
      write('prisma.config.ts', "export default { schema: 'prisma/schema.prisma' };\n");
      const { prompt } = scriptedPrompt();

      const error = await rejectionOf(
        resolveInputs({ cwd: projectDir, flags: flags(), prompt, packageManager: 'pnpm' }),
      );

      expect(error).toMatchObject({
        nextActions: expect.arrayContaining([
          {
            kind: 'edit-file',
            label:
              "Rename prisma.config.ts to prisma6.config.ts and import defineConfig from 'prisma6/config' in it, so that only the Prisma 6 CLI reads it.",
          },
        ]),
        meta: { prisma6Config: null },
      });
    });

    it(
      'warns a starter run that it takes the prisma name and prisma.config.ts from Prisma 6, and keeps the module type',
      async () => {
        writePrisma6Project();
        const runner: PackageManagerRunner = async () => {
          installs += 1;
          return { exitCode: 0, stderr: '' };
        };
        const cli = createTestCli({
          commands: BIN_COMMANDS,
          groups: BIN_GROUPS,
          version: '8.0.0-rc.45',
          packageManagerRunner: runner,
        });

        const run = await cli.run(
          ['orm', 'init', '--target', 'mongodb', '--authoring', 'psl', '--skip-install', '--json'],
          { cwd: projectDir },
        );
        const manifest = JSON.parse(readFileSync(join(projectDir, 'package.json'), 'utf-8'));

        expect(run.exitCode).toBe(0);
        expect(manifest).not.toHaveProperty('type');
        expect(initWarnings(run)).toEqual(
          expect.arrayContaining([
            'prisma/schema.prisma is a Prisma 6 MongoDB schema, which this run leaves alone, but this run breaks the Prisma 6 CLI: it writes prisma.config.ts, which the Prisma 6 CLI reads too, so every Prisma 6 command fails until Prisma 6 gets its own config file, and its install step replaces the Prisma 6 CLI with the Prisma 8 CLI. Run `prisma orm init` without --target and --authoring to see how to keep Prisma 6 working and read this schema instead.',
          ]),
        );
        expect(existsSync(join(projectDir, 'prisma/schema.prisma'))).toBe(true);
        expect(installs).toBe(0);
      },
      timeouts.coldTransformImport,
    );
  },
  timeouts.coldTransformImport,
);
