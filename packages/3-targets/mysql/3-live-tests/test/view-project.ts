import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { ormCommandFamily } from '@internal/cli';
import { MigrationCLI } from '@internal/cli/migration-cli';
import { loadOrmConfig } from '@internal/cli/test';
import { createTestCli } from '@prisma/cli-engine/testing';
import {
  type MysqlServerVariable,
  queryMysqlDatabase,
  withMysqlDatabase,
} from '@repo/test-utils/mysql-database';

import { expect } from 'vitest';

/** The server a project uses, as the project's files name it. */
export interface ViewServer {
  readonly displayName: string;
  readonly urlVariable: MysqlServerVariable;
  readonly targetId: 'mysql' | 'mariadb';
  readonly facade: '@internal/mysql' | '@internal/mariadb';
  /** The names of the capability lists that the facade exports. */
  readonly capabilities: readonly [server: string, driver: string];
}

export const mysqlViewServer: ViewServer = {
  displayName: 'MySQL',
  urlVariable: 'MYSQL_URL',
  targetId: 'mysql',
  facade: '@internal/mysql',
  capabilities: ['mysql8_4', 'mysqlDriver'],
};

export const mariadbViewServer: ViewServer = {
  displayName: 'MariaDB',
  urlVariable: 'MARIADB_URL',
  targetId: 'mariadb',
  facade: '@internal/mariadb',
  capabilities: ['mariadb10_11', 'mariadbDriver'],
};

/** The columns of a table or view, each with its type call, such as `Int()` or `String({ length: 20 }).optional()`, or the members of an enum, as in `enum:open,done`. */
type Columns = Readonly<Record<string, string>>;

export interface ViewSpec {
  /** Each table has an `id Int` key beside its columns. */
  readonly tables?: Readonly<Record<string, Columns>>;
  readonly views?: Readonly<Record<string, Columns>>;
  readonly observed?: readonly string[];
  /** Tables that Prisma doesn't manage, without a key: how 8.0 reads a view. */
  readonly unmanagedTables?: Readonly<Record<string, Columns>>;
  readonly unmanagedPolicy?: 'external' | 'observed';
}

const modelName = (name: string) =>
  `${name.charAt(0).toUpperCase()}${name.slice(1)}`.replaceAll(/\W/g, '_');

function contractSource({ facade, capabilities }: ViewServer, spec: ViewSpec): string {
  const fields = (columns: Columns) =>
    Object.entries(columns)
      .map(([column, type]) => {
        if (type.startsWith('enum:')) {
          const members = type.slice('enum:'.length).split(',');
          const written = members.map((name) => `member('${name}', '${name}')`).join(', ');
          return `${column}: field.namedType(enumType('E_${column}', { codecId: 'mysql/enum@1' }, ${written}))`;
        }
        const [call = type, optional] = type.split('.optional');
        return `${column}: field.column(type.${call})${optional === undefined ? '' : '.optional()'}`;
      })
      .join(', ');
  const modelOf = (name: string, written: string, storage: string) =>
    `${modelName(name)}: model('${modelName(name)}', { fields: { ${written} } }).sql({ ${storage} })`;
  const models = [
    ...Object.entries(spec.tables ?? {}).map(([name, columns]) =>
      modelOf(name, `id: field.column(type.Int()).id(), ${fields(columns)}`, `table: '${name}'`),
    ),
    ...Object.entries(spec.unmanagedTables ?? {}).map(([name, columns]) =>
      modelOf(
        name,
        fields(columns),
        `table: '${name}', control: '${spec.unmanagedPolicy ?? 'observed'}'`,
      ),
    ),
    ...Object.entries(spec.views ?? {}).map(([name, columns]) =>
      modelOf(
        name,
        fields(columns),
        `view: '${name}'${spec.observed?.includes(name) === true ? ", control: 'observed'" : ''}`,
      ),
    ),
  ];
  return `import { defineContract, enumType, member, sql, ${capabilities.join(', ')} } from '${facade}/contract-builder';

export const contract = defineContract(
  { requiredCapabilities: [${capabilities.map((name) => `...${name}`).join(', ')}] },
  ({ field, model, type }) => ({ models: { ${models.join(',\n    ')} } }),
);
`;
}

const configSource = (
  { facade }: ViewServer,
  url: string,
  contractPath: string,
) => `import { defineConfig } from '${facade}/config';
import { definePrismaConfig } from '@prisma/cli-engine';

export default definePrismaConfig({
  orm: defineConfig({
    contract: { path: ${JSON.stringify(contractPath)} },
    output: '.',
    db: { connection: ${JSON.stringify(url)} },
    migrations: { dir: 'migrations' },
  }),
});
`;

interface Run {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** The text of a run without colours and line breaks. */
export function textOf(run: Run): string {
  return stripVTControlCharacters(`${run.stderr} ${run.stdout}`).replace(/\s+/g, ' ');
}

/** The text of a failed run without colours and line breaks. */
export function failureText(run: Run): string {
  expect(run.exitCode, run.stdout).not.toBe(0);
  return textOf(run);
}

function commandGroups(paths: readonly string[]): Record<string, { readonly brief: string }> {
  const names = paths.flatMap((path) => {
    const segments = path.split(' ');
    return segments.slice(1).map((_, index) => segments.slice(0, index + 1).join(' '));
  });
  return Object.fromEntries(names.map((name) => [name, { brief: `${name} commands` }]));
}

class Captured extends Writable {
  text = '';

  override _write(chunk: Buffer | string, _encoding: BufferEncoding, done: () => void): void {
    this.text += chunk.toString();
    done();
  }
}

const PROJECTS = fileURLToPath(new URL('../wip/', import.meta.url));

export type ViewProject = ReturnType<typeof projectIn>;

/** Runs `test` with a project whose contract is a `contract.ts`, and a database, of its own. */
export async function withViewProject(
  server: ViewServer,
  test: (project: ViewProject) => Promise<void>,
): Promise<void> {
  await withMysqlDatabase(async ({ url }) => {
    const testDir = join(PROJECTS, `views-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    mkdirSync(testDir, { recursive: true });
    try {
      await test(projectIn(testDir, server, url));
    } finally {
      rmSync(testDir, { recursive: true, force: true });
    }
  }, server.urlVariable);
}

/** Runs `use` with the arguments that name another, empty database. */
export async function withOtherDatabase(
  server: ViewServer,
  use: (argv: readonly string[]) => Promise<void>,
): Promise<void> {
  await withMysqlDatabase(({ url }) => use(['--db', url]), server.urlVariable);
}

function projectIn(testDir: string, server: ViewServer, url: string) {
  writeFileSync(
    join(testDir, 'package.json'),
    JSON.stringify({ name: 'view-test-project', private: true, type: 'module' }),
  );
  const configPath = join(testDir, 'prisma.config.ts');
  let emits = 0;
  const commands = { ...ormCommandFamily.commands };
  const cli = createTestCli({
    commandFamilies: [ormCommandFamily],
    commands,
    groups: commandGroups(Object.keys(commands)),
    loadConfig: (path) => loadOrmConfig({ cwd: testDir, configPath: path ?? configPath }),
  });
  const run = (...argv: readonly string[]): Promise<Run> =>
    cli.run([...argv], { cwd: testDir, isTty: { stdout: true, stderr: true } });
  const succeed = async (...argv: readonly string[]): Promise<Run> => {
    const result = await run(...argv);
    expect(result.exitCode, `${argv.join(' ')}\n${result.stderr}\n${result.stdout}`).toBe(0);
    return result;
  };
  const migrations = join(testDir, 'migrations/app');
  const directories = (): readonly string[] =>
    existsSync(migrations)
      ? readdirSync(migrations).filter((name) => existsSync(join(migrations, name, 'migration.ts')))
      : [];
  const written = (name: string): string => {
    const directory = directories().find((found) => found.endsWith(`_${name}`));
    if (directory === undefined) throw new Error(`No migration ${name} was written.`);
    return directory;
  };
  return {
    url,
    run,
    succeed,
    /** Changes the contract source and emits it, each time from a file of its own: Node.js keeps a module it has loaded, and all commands of a test run in one process. */
    async emit(spec: ViewSpec): Promise<void> {
      emits += 1;
      const contractPath = `./contract-${emits}.ts`;
      writeFileSync(join(testDir, contractPath), contractSource(server, spec));
      writeFileSync(configPath, configSource(server, url, contractPath));
      await succeed('contract', 'emit');
    },
    /** Plans a migration, from the newest one unless told otherwise. */
    async plan(name: string, ...argv: readonly string[]) {
      const newest = [...directories()].sort().at(-1);
      const from = argv.includes('--from') || newest === undefined ? [] : ['--from', newest];
      const planned = await succeed('migration', 'plan', '--name', name, ...from, ...argv);
      const directory = written(name);
      return { planned, directory, migrationTs: join(migrations, directory, 'migration.ts') };
    },
    /** Writes an empty migration that starts and ends at the contract, and returns its `migration.ts`. */
    async newMigration(name: string, from: string): Promise<string> {
      await succeed('migration', 'new', '--name', name, '--from', from);
      return join(migrations, written(name), 'migration.ts');
    },
    /** Edits a `migration.ts` and runs it, which writes its operations. */
    async editMigration(migrationTs: string, edit: (source: string) => string): Promise<void> {
      const source = edit(readFileSync(migrationTs, 'utf-8'));
      writeFileSync(migrationTs, source);
      const moduleUrl = pathToFileURL(migrationTs).href;
      const version = createHash('sha1').update(source).digest('hex');
      const module: { default: Parameters<typeof MigrationCLI.run>[1] } = await import(
        `${moduleUrl}?v=${version}`
      );
      const stderr = new Captured();
      const [exitCode, cwd] = [process.exitCode, process.cwd()];
      try {
        process.chdir(testDir);
        const code = await MigrationCLI.run(moduleUrl, module.default, {
          argv: [process.execPath, migrationTs],
          stdout: new Captured(),
          stderr,
        });
        expect(code, stderr.text).toBe(0);
      } finally {
        process.chdir(cwd);
        process.exitCode = exitCode;
      }
    },
  };
}

/** Fills the placeholder of a view's step. */
export function fillView(name: string, sql: string) {
  return (source: string): string => {
    const slot = new RegExp(`placeholder\\('the SQL that (?:creates|drops) view \`${name}\`'\\)`);
    expect(source).toMatch(slot);
    return source.replace(slot, () => JSON.stringify(sql));
  };
}

/** Adds `rawSql` steps before and after the planned ones, as a user does by hand. */
export function withSteps(
  { facade, targetId }: ViewServer,
  steps: { readonly before?: readonly string[]; readonly after?: readonly string[] },
) {
  const written = (id: string, statements: readonly string[] = []) =>
    statements
      .map(
        (sql, index) =>
          `rawSql(${JSON.stringify({
            id: `${id}-${index}`,
            label: `${id} ${index}`,
            operationClass: 'widening',
            target: { id: targetId },
            precheck: [],
            execute: [{ description: `${id} ${index}`, sql }],
            postcheck: [],
          })}),\n`,
      )
      .join('');
  return (source: string): string =>
    (source.includes('rawSql')
      ? source
      : source.replace(
          'import type',
          (before) => `import { rawSql } from '${facade}/migration';\n${before}`,
        )
    )
      .replace('return [', () => `return [\n${written('first', steps.before)}`)
      .replace(/,?\s*\];\n {2}\}\n\}/, () => `,\n${written('last', steps.after)}    ];\n  }\n}`);
}

/** The statement that the comment of a step gives, with its `SELECT` filled in. */
export function statementOfComment(source: string, select: string): string {
  return source
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('//   '))
    .map((line) => line.slice(5))
    .join('\n')
    .replace('SELECT ...', select);
}

export async function execute(url: string, ...statements: readonly string[]): Promise<void> {
  for (const statement of statements) await queryMysqlDatabase(url, statement);
}

export const rowsOf = queryMysqlDatabase;

/** The application's tables and views, and whether its contract is signed. */
export async function stateOf(url: string) {
  const rows = await queryMysqlDatabase(
    url,
    'SELECT TABLE_NAME AS name, TABLE_TYPE AS type FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME',
  );
  const names = rows.map(({ name }) => String(name));
  const signed =
    names.includes('prisma_signatures') &&
    (await queryMysqlDatabase(url, "SELECT 1 FROM prisma_signatures WHERE space = 'app'"))
      .length === 1;
  return {
    relations: Object.fromEntries(
      rows
        .filter(({ name }) => !String(name).startsWith('prisma_'))
        .map(({ name, type }) => [name, type === 'VIEW' ? 'view' : 'table']),
    ),
    signed,
  };
}
