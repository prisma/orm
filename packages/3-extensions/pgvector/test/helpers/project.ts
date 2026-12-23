import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { ormCommandFamily } from '@internal/cli';
import { defineConfig } from '@internal/postgres/config';
import { createTestCli } from '@prisma/cli-engine/testing';
import { dirname, join } from 'pathe';
import pgvectorControl from '../../src/exports/control';

type PostgresConfig = Parameters<typeof defineConfig>[0];

/** The parent of every command path, which the test harness needs named: `db` for `db sign`. */
const groups = Object.fromEntries(
  Object.keys(ormCommandFamily.commands)
    .map((path) => path.split(' ').slice(0, -1).join(' '))
    .filter((group) => group !== '')
    .map((group) => [group, { brief: `${group} commands` }]),
);

const packageDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** A project in a directory of its own, on which the real `prisma` commands run in process with pgvector in the config. The directory is inside the package, where `node migration.ts` resolves the packages it imports, and `dist-*` is ignored by git. */
export async function createProject(connectionString: string) {
  const dir = await mkdtemp(join(packageDir, 'dist-test-project-'));
  let contract: PostgresConfig['contract'];
  const cli = createTestCli({
    commandFamilies: [ormCommandFamily],
    commands: { ...ormCommandFamily.commands },
    groups,
    loadConfig: async () => ({
      files: [
        {
          path: join(dir, 'prisma.config.ts'),
          sections: {
            orm: defineConfig({
              contract,
              extensions: [pgvectorControl],
              db: { connection: connectionString },
              migrations: { dir: 'migrations' },
            }),
          },
        },
      ],
      diagnostics: [],
    }),
  });

  await writeFile(
    join(dir, 'package.json'),
    JSON.stringify({ name: 'pgvector-test-project', private: true, type: 'module' }),
  );

  async function run(...argv: readonly string[]) {
    const result = await cli.run([...argv], {
      cwd: dir,
      isTty: { stdout: false, stderr: false },
    });
    return { exitCode: result.exitCode, output: `${result.stdout}\n${result.stderr}` };
  }

  return {
    /** Points the config's `contract` at another source. */
    useContract(next: PostgresConfig['contract']) {
      contract = next;
    },
    run,
    /** Runs a command that has to succeed, and returns what it printed. */
    async runOk(...argv: readonly string[]): Promise<string> {
      const { exitCode, output } = await run(...argv);
      if (exitCode !== 0) throw new Error(`prisma ${argv.join(' ')} exited ${exitCode}\n${output}`);
      return output;
    },
    write: (file: string, text: string) => writeFile(join(dir, file), text),
    read: (file: string) => readFile(join(dir, file), 'utf8'),
    /** The folder of the migration planned under this name, relative to the project. */
    async migrationFolder(name: string): Promise<string> {
      const folders = await readdir(join(dir, 'migrations/app'));
      const folder = folders.find((entry) => entry.endsWith(`_${name}`));
      if (folder === undefined) throw new Error(`no migration ${name} in ${folders.join(', ')}`);
      return `migrations/app/${folder}`;
    },
    removeFolder: (folder: string) => rm(join(dir, folder), { recursive: true }),
    /** Runs `node migration.ts` in a migration's folder, which writes its `ops.json` and `migration.json` again. */
    async runMigrationFile(folder: string) {
      await writeFile(
        join(dir, 'prisma.config.ts'),
        `import { definePrismaConfig } from '@prisma/cli-engine';
import { defineConfig } from '@internal/postgres/config';
import pgvector from '../src/exports/control';

export default definePrismaConfig({
  orm: defineConfig({ contract: './contract.prisma', extensions: [pgvector], migrations: { dir: 'migrations' } }),
});
`,
      );
      const { status, stderr } = spawnSync(process.execPath, ['migration.ts'], {
        cwd: join(dir, folder),
        encoding: 'utf8',
      });
      if (status !== 0) throw new Error(`node migration.ts exited ${status}\n${stderr}`);
    },
    remove: () => rm(dir, { recursive: true, force: true }),
  };
}
