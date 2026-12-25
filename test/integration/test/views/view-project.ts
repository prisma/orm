import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ifDefined } from '@internal/utils/defined';
import { withClient } from '@repo/test-utils';
import stripAnsi from 'strip-ansi';
import { expect } from 'vitest';
import {
  type EngineRunResult,
  runMigrationFile,
  runOnEngine,
  setupTestDirectoryFromFixtures,
} from '../utils/cli-test-helpers';
import type { ContractSpec } from './contract-with';

const CONTRACT_WITH = fileURLToPath(new URL('./contract-with', import.meta.url));

/** The text of a run without colours and line breaks. */
export function textOf(run: EngineRunResult): string {
  return stripAnsi(`${run.stderr} ${run.stdout}`).replace(/\s+/g, ' ');
}

/** The text of a failed run without colours and line breaks. */
export function failureText(run: EngineRunResult): string {
  expect(run.exitCode, run.stdout).not.toBe(0);
  return textOf(run);
}

type SchemaLanguage = 'schema' | 'printed' | 'prisma7';

/** The Prisma schema that a project's contract is read from, and the source that reads it: a Prisma 8 schema, one that `contract print` wrote, which lists the capabilities itself, or a Prisma 7 schema. */
const schemaSources: Readonly<
  Record<SchemaLanguage, { readonly file: string; readonly contract: string }>
> = {
  schema: {
    file: 'contract.prisma',
    contract:
      "{ path: './contract.prisma', requiredCapabilities: [...postgres18, ...postgresDriver] }",
  },
  printed: { file: 'contract.prisma', contract: "'./contract.prisma'" },
  prisma7: {
    file: 'schema.prisma',
    contract:
      "prisma7Schema('./schema.prisma', { requiredCapabilities: [...postgres18, ...postgresDriver] })",
  },
};

const schemaConfig = (connectionString: string, language: SchemaLanguage) => `
import { defineConfig as ormConfig, postgres18, postgresDriver, prisma7Schema } from '@internal/postgres/config';
import { definePrismaConfig } from '@prisma/cli-engine';

export default definePrismaConfig({
  orm: ormConfig({
    contract: ${schemaSources[language].contract},
    output: 'src/prisma',
    db: { connection: ${JSON.stringify(connectionString)} },
  }),
});
`;

export function viewProject(
  createTempDir: () => string,
  connectionString: string,
  startLanguage: 'typescript' | SchemaLanguage = 'typescript',
) {
  const project = setupTestDirectoryFromFixtures(
    createTempDir,
    'db-sign',
    'prisma.config.with-db.ts',
    {
      '{{DB_URL}}': connectionString,
      '    db: {':
        "    migrations: { dir: 'migrations', module: '@internal/postgres/migration' },\n    db: {",
    },
  );

  let { contractPath } = project;
  /** Reads the contract from a Prisma schema in this language from now on. */
  const useSchema = (language: SchemaLanguage): void => {
    writeFileSync(project.configPath, schemaConfig(connectionString, language));
    contractPath = join(project.testDir, schemaSources[language].file);
  };
  if (startLanguage !== 'typescript') useSchema(startLanguage);

  const run = (...argv: readonly string[]) => runOnEngine(project, argv);
  const succeed = async (...argv: readonly string[]): Promise<EngineRunResult> => {
    const result = await run(...argv);
    expect(result.exitCode, `${argv.join(' ')}\n${result.stderr}\n${result.stdout}`).toBe(0);
    return result;
  };

  const emitSource = async (source: string): Promise<void> => {
    writeFileSync(contractPath, source);
    await succeed('contract', 'emit');
  };

  const migrations = join(project.testDir, 'migrations/app');
  const directories = (): readonly string[] =>
    existsSync(migrations)
      ? readdirSync(migrations).filter((name) => existsSync(join(migrations, name, 'migration.ts')))
      : [];

  return {
    testDir: project.testDir,
    run,
    succeed,
    useSchema,
    /** Changes the contract source and emits it. */
    emit: (spec: ContractSpec): Promise<void> =>
      emitSource(
        `import { contractWith } from ${JSON.stringify(CONTRACT_WITH)};\nexport const contract = contractWith(${JSON.stringify(spec)});\n`,
      ),
    emitSource,
    /** Writes an empty migration that starts and ends at the contract, and returns the path of its migration.ts. */
    async newMigration(name: string, from: string): Promise<string> {
      await succeed('migration', 'new', '--name', name, '--from', from);
      const written = directories().find((directory) => directory.endsWith(`_${name}`));
      if (written === undefined) throw new Error(`No migration ${name} was written.`);
      return join(migrations, written, 'migration.ts');
    },
    /** Plans a migration and returns the path of its migration.ts, with the run, and that of a baseline the plan wrote before it. */
    async plan(name: string, ...argv: readonly string[]) {
      const before = directories();
      const planned = await succeed('migration', 'plan', '--name', name, ...argv);
      const written = directories().filter((directory) => !before.includes(directory));
      const planOf = written.find((directory) => directory.endsWith(`_${name}`));
      if (planOf === undefined) throw new Error(`No migration ${name} was written.`);
      const baseline = written.find((directory) => directory !== planOf);
      return {
        planned,
        directory: planOf,
        migrationTs: join(migrations, planOf, 'migration.ts'),
        ...ifDefined(
          'baselineTs',
          baseline === undefined ? undefined : join(migrations, baseline, 'migration.ts'),
        ),
      };
    },
    /** Edits a migration.ts and runs it with node, which writes its operations. */
    async editMigration(migrationTs: string, edit: (source: string) => string): Promise<void> {
      writeFileSync(migrationTs, edit(readFileSync(migrationTs, 'utf-8')));
      const written = await runMigrationFile(migrationTs, [], project.testDir);
      expect(written.exitCode, written.stderr).toBe(0);
    },
  };
}

/** Fills the step of a view with SQL. */
export function fillView(name: string, sql: string, schema = 'public') {
  return (source: string): string => {
    const slot = `placeholder('the SQL of view "${schema}"."${name}"')`;
    expect(source).toContain(slot);
    return source.replace(slot, JSON.stringify(sql));
  };
}

function sqlStep(id: string, sql: string): string {
  return `rawSql(${JSON.stringify({
    id,
    label: id,
    operationClass: 'widening',
    target: { id: 'postgres' },
    precheck: [],
    execute: [{ description: id, sql }],
    postcheck: [],
  })}),\n`;
}

/** Adds `rawSql` steps before and after the planned ones, as a user does by hand. */
export function withSteps(steps: { readonly before: string; readonly after?: string }) {
  return (source: string): string =>
    source
      .replace('import type', (before) =>
        source.includes('rawSql')
          ? before
          : `import { rawSql } from '@internal/postgres/migration';\n${before}`,
      )
      .replace('return [', `return [\n${sqlStep('first', steps.before)}`)
      .replace(
        /,?\s*\];\n {2}\}\n\}/,
        `,\n${steps.after === undefined ? '' : sqlStep('last', steps.after)}    ];\n  }\n}`,
      );
}

/** Deletes the `rawSql` step of a view with its comment, as a comment allows. */
export function deleteViewStep(source: string): string {
  const start = source.indexOf('// The declaration of view');
  const end = source.indexOf('postcheck: [],', start);
  expect(start).toBeGreaterThan(-1);
  return source.slice(0, start) + source.slice(end).replace(/^postcheck: \[\],\s*\}\),?/, '');
}

/** The SQL a step's comment gives, for a plain or a materialized view, with its SELECT filled in. */
export function sqlOfComment(source: string, kind: 'view' | 'materialized view', select: string) {
  const lines = source
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('//'))
    .map((line) => line.slice(2));
  const split = lines.findIndex((line) => line.includes('for a materialized view'));
  const block = kind === 'view' ? lines.slice(0, split) : lines.slice(split);
  return block
    .filter((line) => line.startsWith('   '))
    .join('\n')
    .replace('SELECT ...', select);
}

export function execute(connectionString: string, ...statements: readonly string[]) {
  return withClient(connectionString, async (client) => {
    for (const statement of statements) await client.query(statement);
  });
}

/** The relations of `public` with their kind, and whether the application's contract is signed. */
export function stateOf(connectionString: string) {
  return withClient(connectionString, async (client) => {
    const { rows } = await client.query<{ name: string; kind: string }>(
      `select relname as name, relkind::text as kind from pg_class
       where relnamespace = 'public'::regnamespace and relkind in ('r', 'v', 'm') order by relname`,
    );
    const control = await client.query(
      `select to_regclass('prisma.signatures') is not null as there`,
    );
    const signed = control.rows[0].there
      ? (await client.query("select 1 from prisma.signatures where space = 'app'")).rows.length ===
        1
      : false;
    return { relations: Object.fromEntries(rows.map(({ name, kind }) => [name, kind])), signed };
  });
}
