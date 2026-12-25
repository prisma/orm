import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect } from 'vitest';
import { writeProjectManifest } from '../utils/cli-test-helpers';
import { sqlitePslConfigFixture, sqliteTsConfigFixture } from '../utils/journey-test-helpers';
import { projectOf } from './view-project';

type FieldType = 'Int' | 'BigInt' | 'String' | 'Float' | 'DateTime';
type Columns = Readonly<Record<string, FieldType>>;

export interface SqliteSpec {
  /** Each table has an `id Int` key beside its columns. */
  readonly tables?: Readonly<Record<string, Columns>>;
  /** The default of each column that has one, as in `orders.region`. */
  readonly defaults?: Readonly<Record<string, string>>;
  readonly views?: Readonly<Record<string, Columns>>;
  readonly observed?: readonly string[];
  /** Tables that Prisma doesn't manage, without a key: how 8.0 reads a view. */
  readonly unmanagedTables?: Readonly<Record<string, Columns>>;
  readonly unmanagedPolicy?: 'external' | 'observed';
  readonly modelNames?: Readonly<Record<string, string>>;
}

/** The contract source of a project, with its views declared as a user declares them. */
function contractSource(spec: SqliteSpec): string {
  const modelName = (name: string) =>
    spec.modelNames?.[name] ?? `${name.charAt(0).toUpperCase()}${name.slice(1)}`;
  const fields = (table: string, columns: Columns) =>
    Object.entries(columns)
      .map(([column, type]) => {
        const value = spec.defaults?.[`${table}.${column}`];
        const withDefault = value === undefined ? '' : `.default(${JSON.stringify(value)})`;
        return `${column}: field.column(type.${type}())${withDefault}`;
      })
      .join(', ');
  const models = [
    ...Object.entries(spec.tables ?? {}).map(
      ([name, columns]) =>
        `${modelName(name)}: model('${modelName(name)}', { fields: { id: field.column(type.Int()).id(), ${fields(name, columns)} } }).sql({ table: '${name}' })`,
    ),
    ...Object.entries(spec.unmanagedTables ?? {}).map(
      ([name, columns]) =>
        `${modelName(name)}: model('${modelName(name)}', { fields: { ${fields(name, columns)} } }).sql({ table: '${name}', control: '${spec.unmanagedPolicy ?? 'observed'}' })`,
    ),
    ...Object.entries(spec.views ?? {}).map(
      ([name, columns]) =>
        `${modelName(name)}: model('${modelName(name)}', { fields: { ${fields(name, columns)} } }).sql({ view: '${name}'${spec.observed?.includes(name) === true ? ", control: 'observed'" : ''} })`,
    ),
  ];
  return `import { defineContract, sqlite3_39, sqliteDriver } from '@internal/sqlite/contract-builder';

export const contract = defineContract(
  { requiredCapabilities: [...sqlite3_39, ...sqliteDriver] },
  ({ field, model, type }) => ({ models: { ${models.join(',\n    ')} } }),
);
`;
}

/** A project on a SQLite file, with a `contract.ts` or a Prisma schema. */
export function sqliteViewProject(
  createTempDir: () => string,
  language: 'typescript' | 'schema' = 'typescript',
) {
  const [configFixture, contractFile] =
    language === 'schema'
      ? [sqlitePslConfigFixture, 'contract.prisma']
      : [sqliteTsConfigFixture, 'contract.ts'];
  const testDir = createTempDir();
  writeProjectManifest(testDir);
  mkdirSync(testDir, { recursive: true });
  const file = join(testDir, 'app.db');
  const configPath = join(testDir, 'prisma.config.ts');
  writeFileSync(
    configPath,
    readFileSync(configFixture, 'utf-8').replace('{{DB_PATH}}', () => file),
  );
  const project = projectOf({ testDir, configPath, contractPath: join(testDir, contractFile) });
  return {
    ...project,
    file,
    otherFile: join(testDir, 'other.db'),
    /** Changes the contract source and emits it. */
    emit: (spec: SqliteSpec): Promise<void> => project.emitSource(contractSource(spec)),
  };
}

function using<Result>(file: string, use: (db: DatabaseSync) => Result): Result {
  const db = new DatabaseSync(file);
  try {
    return use(db);
  } finally {
    db.close();
  }
}

export function execute(file: string, ...statements: readonly string[]): void {
  using(file, (db) => {
    for (const statement of statements) db.exec(statement);
  });
}

export function rowsOf(file: string, sql: string): readonly Record<string, unknown>[] {
  return using(file, (db) =>
    db
      .prepare(sql)
      .all()
      .map((row) => ({ ...row })),
  );
}

/** The application's tables and views, and whether its contract is signed. */
export function stateOf(file: string) {
  const relations = Object.fromEntries(
    rowsOf(
      file,
      "SELECT name, type FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT IN ('sqlite_sequence', 'prisma_signatures', 'prisma_config', 'prisma_ledger') ORDER BY name",
    ).map(({ name, type }) => [name, type]),
  );
  const [signatures] = rowsOf(
    file,
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'prisma_signatures'",
  );
  const signed =
    signatures !== undefined &&
    rowsOf(file, "SELECT 1 FROM prisma_signatures WHERE space = 'app'").length === 1;
  return { relations, signed };
}

/** Fills the placeholders of a view's step. */
export function fillSqliteView(
  name: string,
  sql: { readonly drop?: string; readonly create?: string },
) {
  return (source: string): string =>
    (['drop', 'create'] as const).reduce((filled, change) => {
      const statement = sql[change];
      const slot = `placeholder('the SQL that ${change}s view "${name}"')`;
      expect(filled.includes(slot), `${slot} in ${filled}`).toBe(statement !== undefined);
      return statement === undefined ? filled : filled.replace(slot, JSON.stringify(statement));
    }, source);
}

/** The statements that the comment of a step gives, with their SELECT filled in. */
export function statementsOfComment(source: string, select: string): readonly string[] {
  const lines = source.split('\n').map((line) => line.trim());
  const blocks: string[][] = [[]];
  for (const line of lines) {
    if (line.startsWith('//   ') && !line.startsWith('//   {')) blocks.at(-1)?.push(line.slice(5));
    else if (blocks.at(-1)?.length !== 0) blocks.push([]);
  }
  return blocks
    .filter((block) => block.length > 0)
    .map((block) => block.join('\n').replace('SELECT ...', select));
}
