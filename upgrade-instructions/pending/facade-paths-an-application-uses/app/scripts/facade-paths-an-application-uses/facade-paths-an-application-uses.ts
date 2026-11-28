#!/usr/bin/env node
/**
 * Changes each import of a path the database packages (`@prisma/orm-postgres`, `@prisma/orm-sqlite`, `@prisma/orm-mysql`, `@prisma/orm-mariadb`, `@prisma/orm-mongo`) no longer publish to the path that publishes the same module. A database package forwarded these paths from the platform packages; the platform package still publishes each of them, under its own name. `target/pack` and `family/pack` become the database package's own `target` and `family`, which export the same pack. An import of only `param` from `relational-core/expression`, or of only `isStructuredError` from `utils/structured-error`, becomes an import from the database package's own `runtime`.
 *
 * Usage: node facade-paths-an-application-uses.ts [project-root]
 *
 * The project root defaults to the working directory. The script walks it, skipping `node_modules`, `dist`, `build` and directories whose name starts with a dot, and rewrites the module specifiers in each `.ts`, `.mts`, `.cts`, `.tsx`, `.js`, `.mjs`, `.cjs` and `.jsx` file in place. It changes nothing else in a file, prints each file it changed, and a second run changes nothing.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const AUDIENCE: 'app' | 'extension' = 'app';

type Facade = 'postgres' | 'sqlite' | 'mysql' | 'mariadb' | 'mongo';

const SQL_KEPT = [
  'builder/runtime',
  'builder/types',
  'components/runtime',
  'config',
  'contract/types',
  'contract-builder',
  'contract-types',
  'control',
  'family-contract/types',
  'family/control',
  'family-runtime',
  'init',
  'migration',
  'migration-tools/aggregate',
  'migration-tools/hash',
  'migration-tools/io',
  'migration-tools/spaces',
  'orm-client',
  'runtime',
  'static',
  'target/migration',
  'target/runtime',
  'vite-plugin-contract-emit',
];

const KEPT: Readonly<Record<Facade, ReadonlySet<string>>> = {
  postgres: new Set([
    ...SQL_KEPT,
    'adapter/column-types',
    'family',
    'serverless',
    'target',
    'target/codec-ids',
    'target/codec-types',
    'target/full-text',
    'target/operation-types',
    'target/planner-target-details',
  ]),
  sqlite: new Set([
    ...SQL_KEPT,
    'adapter/column-types',
    'target/codec-ids',
    'target/codec-types',
    'target/planner-target-details',
  ]),
  mysql: new Set([
    ...SQL_KEPT,
    'adapter/codec-types',
    'define-contract',
    'target/codec-ids',
    'target/codec-types',
  ]),
  mariadb: new Set([...SQL_KEPT, 'adapter/codec-types']),
  mongo: new Set([
    'bson',
    'components/runtime',
    'config',
    'contract/types',
    'contract-builder',
    'contract-types',
    'control',
    'family',
    'family/control',
    'family-contract',
    'family-runtime',
    'init',
    'migration',
    'migration-tools/aggregate',
    'migration-tools/hash',
    'migration-tools/io',
    'migration-tools/spaces',
    'orm',
    'query-ast/execution',
    'query-builder',
    'runtime',
    'static',
    'target',
    'target/codec-ids',
    'target/codec-types',
    'target/migration',
    'target/runtime',
    'value',
    'vite-plugin-contract-emit',
  ]),
};

const TARGET_PACKAGE: Readonly<Record<Facade, string>> = {
  postgres: '@prisma/orm-target-postgres',
  sqlite: '@prisma/orm-target-sqlite',
  mysql: '@prisma/orm-target-mysql',
  mariadb: '@prisma/orm-target-mariadb',
  mongo: '@prisma/orm-target-mongo',
};

const FACADES_WITH_OWN_PACKS: ReadonlySet<Facade> = new Set(['postgres', 'mongo']);

function familyPackage(facade: Facade): string {
  return facade === 'mongo' ? '@prisma/orm-family-mongo' : '@prisma/orm-family-sql';
}

/** The specifier that publishes what `@prisma/orm-<facade>/<subpath>` did, or undefined when the path is still published or was never a forwarded one. */
export function replacementOf(facade: Facade, subpath: string): string | undefined {
  if (KEPT[facade].has(subpath)) return undefined;
  const [entry = '', ...rest] = subpath.split('/');
  const tail = rest.length === 0 ? '' : `/${rest.join('/')}`;
  if (AUDIENCE === 'app' && FACADES_WITH_OWN_PACKS.has(facade) && tail === '/pack') {
    if (entry === 'target' || entry === 'family') return `@prisma/orm-${facade}/${entry}`;
  }
  switch (entry) {
    case 'adapter':
    case 'driver':
    case 'target':
      return `${TARGET_PACKAGE[facade]}/${entry}${tail}`;
    case 'components':
    case 'contract':
    case 'utils':
      return `@prisma/orm-framework/${entry}${tail}`;
    case 'family-contract':
      return `${familyPackage(facade)}/contract${tail}`;
    case 'family':
      return `${familyPackage(facade)}/family${tail}`;
    case 'builder':
    case 'relational-core':
    case 'schema-ir':
    case 'query-ast':
    case 'query-builder':
    case 'value':
      return `${familyPackage(facade)}/${entry}${tail}`;
    case 'migration-tools':
      return `@prisma/orm-toolchain/migration-tools${tail}`;
    default:
      return undefined;
  }
}

const SPECIFIER = /(['"])@prisma\/orm-(postgres|sqlite|mysql|mariadb|mongo)\/([A-Za-z0-9_./-]+)\1/g;

/**
 * In an application, an import of only `param` or only `isStructuredError` becomes an import from
 * the database package's own `runtime`, which re-exports each of them.
 */
const RUNTIME_NAME =
  /(import\s*\{\s*(?:param|isStructuredError)\s*\}\s*from\s*)(['"])@prisma\/orm-(postgres|sqlite|mysql|mariadb|mongo)\/(relational-core\/expression|utils\/structured-error)\2/g;

function runtimeImports(source: string): string {
  if (AUDIENCE !== 'app') return source;
  return source.replace(
    RUNTIME_NAME,
    (whole, head: string, quote: string, facade: Facade, subpath: string) => {
      const name = /\{\s*(\w+)/.exec(head)?.[1];
      const fits =
        (name === 'param' && subpath === 'relational-core/expression' && facade !== 'mongo') ||
        (name === 'isStructuredError' && subpath === 'utils/structured-error');
      return fits ? `${head}${quote}@prisma/orm-${facade}/runtime${quote}` : whole;
    },
  );
}

export function rewrite(source: string): string {
  return runtimeImports(source).replace(
    SPECIFIER,
    (whole, quote: string, facade: Facade, subpath: string) => {
      const replacement = replacementOf(facade, subpath);
      return replacement === undefined ? whole : `${quote}${replacement}${quote}`;
    },
  );
}

const SKIPPED_DIRECTORIES = new Set(['node_modules', 'dist', 'build']);
const SOURCE_FILE = /\.(ts|mts|cts|tsx|js|mjs|cjs|jsx)$/;

function* sourceFiles(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIPPED_DIRECTORIES.has(entry.name) || entry.name.startsWith('.')) continue;
      yield* sourceFiles(join(dir, entry.name));
    } else if (entry.isFile() && SOURCE_FILE.test(entry.name)) {
      yield join(dir, entry.name);
    }
  }
}

function main(): void {
  const root = resolve(process.argv[2] ?? process.cwd());
  for (const file of sourceFiles(root)) {
    const source = readFileSync(file, 'utf8');
    const rewritten = rewrite(source);
    if (rewritten === source) continue;
    writeFileSync(file, rewritten);
    console.log(relative(root, file));
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();
