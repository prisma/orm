import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ormCommandFamily } from '@internal/cli';
import { defineConfig } from '@internal/postgres/config';
import { createTestCli } from '@prisma/cli-engine/testing';
import pgTrgm from '../../src/exports/control';

type PostgresConfig = Parameters<typeof defineConfig>[0];

/** The parent of every command path, which the test harness needs named: `db` for `db sign`. */
const groups = Object.fromEntries(
  Object.keys(ormCommandFamily.commands)
    .map((path) => path.split(' ').slice(0, -1).join(' '))
    .filter((group) => group !== '')
    .map((group) => [group, { brief: `${group} commands` }]),
);

/** A project in a directory of its own, on which the real `prisma` commands run in process with pg_trgm in the config. */
export async function createProject(connectionString: string) {
  const dir = await mkdtemp(join(tmpdir(), 'pg-trgm-project-'));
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
              extensions: [pgTrgm],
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
    JSON.stringify({ name: 'pg_trgm-test-project', private: true, type: 'module' }),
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
    remove: () => rm(dir, { recursive: true, force: true }),
  };
}
