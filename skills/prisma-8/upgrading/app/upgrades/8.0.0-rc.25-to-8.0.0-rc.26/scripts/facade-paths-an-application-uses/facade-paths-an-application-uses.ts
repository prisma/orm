#!/usr/bin/env node
/**
 * Changes each import of a path the database packages (`@prisma/orm-postgres`, `@prisma/orm-sqlite`, `@prisma/orm-mysql`, `@prisma/orm-mariadb`, `@prisma/orm-mongo`) no longer publish to the path that publishes the same module. A database package forwarded these paths from the platform packages; the platform package still publishes each of them, under its own name. Two modules were renamed since: the families' `contract/canonicalization-hooks` is now `contract/normal-form`, and MySQL's `target/marker-lock` is now `target/signature-lock`. An import that takes only the default from `target/pack` or `family/pack` becomes an import from the database package's own `target` or `family`, which export the same pack as their default; one that takes only `param` from `relational-core/expression`, or only `isStructuredError` from `utils/structured-error`, becomes an import from the database package's own `runtime`. Every other import goes to the platform package.
 *
 * Usage: node facade-paths-an-application-uses.ts [project-root]
 *
 * The project root defaults to the working directory. The script walks it, skipping `node_modules`, `dist`, `build`, directories whose name starts with a dot and, in a git repository, the files and folders git ignores, unless git ignores the project root itself, and rewrites the module specifiers in each `.ts`, `.mts`, `.cts`, `.tsx`, `.js`, `.mjs`, `.cjs` and `.jsx` file in place. It changes nothing else in a file, prints each file it changed, and a second run changes nothing.
 */
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const AUDIENCE: 'app' | 'extension' = 'app';

type Facade = 'postgres' | 'sqlite' | 'mysql' | 'mariadb' | 'mongo';

/**
 * The paths each database package published at release 8.0.0-rc.25 and this change removes. Only these
 * are rewritten. A path that release did not publish, such as one an older snapshot imports, is left
 * alone, and so are the `internal/…` paths the `postgres-client-parts-early-access-names` change removes.
 */
export const REMOVED: Readonly<Record<Facade, ReadonlySet<string>>> = {
  postgres: new Set([
    'adapter',
    'adapter/adapter',
    'adapter/control',
    'adapter/runtime',
    'adapter/sql-renderer',
    'adapter/types',
    'builder',
    'components',
    'components/authoring',
    'components/codec',
    'components/components',
    'components/control',
    'components/emission',
    'components/execution',
    'components/ir',
    'components/psl-ast',
    'components/utils',
    'contract',
    'contract/apply-specifier-default-control-policy',
    'contract/contract-validation-error',
    'contract/default-namespace',
    'contract/enum-accessor',
    'contract/hashing',
    'contract/hashing-utils',
    'contract/is-plain-record',
    'contract/resolve-domain-model',
    'contract/validate-domain',
    'contract/validate-once',
    'contract/validate-storage',
    'driver',
    'driver/control',
    'driver/runtime',
    'family-contract',
    'family-contract/authored-check-naming',
    'family-contract/canonicalization-hooks',
    'family-contract/check-expressions',
    'family-contract/codec-json-type',
    'family-contract/contract-view',
    'family-contract/data-type',
    'family-contract/data-type-support',
    'family-contract/entity-handle-lowering-hook',
    'family-contract/entity-kinds',
    'family-contract/factories',
    'family-contract/foreign-key-materialization',
    'family-contract/generated-id-column-aliases',
    'family-contract/index-naming',
    'family-contract/index-type-validation',
    'family-contract/index-types',
    'family-contract/referential-action-sql',
    'family-contract/resolve-storage-table',
    'family-contract/sql-expression',
    'family-contract/validators',
    'family-contract/value-set-derivation-hook',
    'family/control-adapter',
    'family/diff',
    'family/ir',
    'family/migration',
    'family/pack',
    'family/psl-build',
    'family/psl-infer',
    'family/runtime',
    'family/verify',
    'migration-tools/contract-snapshot-store',
    'relational-core',
    'relational-core/aggregate-descriptor-registry',
    'relational-core/codec-descriptor-registry',
    'relational-core/collection-methods',
    'relational-core/contract-free',
    'relational-core/expression',
    'relational-core/functions',
    'relational-core/index-reference',
    'relational-core/middleware',
    'relational-core/plan',
    'relational-core/query-lane-context',
    'relational-core/types',
    'schema-ir/types',
    'target/aggregates',
    'target/codec-descriptor',
    'target/codecs',
    'target/contract-free',
    'target/control',
    'target/data-transform',
    'target/data-types',
    'target/ddl',
    'target/default-normalizer',
    'target/diff-database-schema',
    'target/errors',
    'target/full-text-index-authoring',
    'target/issue-planner',
    'target/marker-lock',
    'target/native-type-normalizer',
    'target/op-factory-call',
    'target/pack',
    'target/planner',
    'target/planner-ddl-builders',
    'target/planner-identity-values',
    'target/planner-produced-postgres-migration',
    'target/planner-schema-lookup',
    'target/planner-sql-checks',
    'target/render-ops',
    'target/render-typescript',
    'target/rls-canonicalize',
    'target/schema-ir-annotations',
    'target/server-version',
    'target/sql-utils',
    'target/types',
    'utils',
    'utils/abortable',
    'utils/array-equal',
    'utils/assertions',
    'utils/canonical-stringify',
    'utils/casts',
    'utils/defined',
    'utils/guards',
    'utils/hash-content',
    'utils/internal-error',
    'utils/json',
    'utils/promise',
    'utils/redact-db-url',
    'utils/result',
    'utils/simplify-deep',
    'utils/structured-error',
    'utils/suppress-idle-connection-errors',
    'utils/text',
    'utils/types',
  ]),
  sqlite: new Set([
    'adapter',
    'adapter/adapter',
    'adapter/control',
    'adapter/runtime',
    'adapter/sql-renderer',
    'adapter/types',
    'builder',
    'components',
    'components/authoring',
    'components/codec',
    'components/components',
    'components/control',
    'components/emission',
    'components/execution',
    'components/ir',
    'components/psl-ast',
    'components/utils',
    'contract',
    'contract/apply-specifier-default-control-policy',
    'contract/contract-validation-error',
    'contract/default-namespace',
    'contract/enum-accessor',
    'contract/hashing',
    'contract/hashing-utils',
    'contract/is-plain-record',
    'contract/resolve-domain-model',
    'contract/validate-domain',
    'contract/validate-once',
    'contract/validate-storage',
    'driver',
    'driver/control',
    'driver/runtime',
    'family-contract',
    'family-contract/authored-check-naming',
    'family-contract/canonicalization-hooks',
    'family-contract/check-expressions',
    'family-contract/codec-json-type',
    'family-contract/contract-view',
    'family-contract/data-type',
    'family-contract/data-type-support',
    'family-contract/entity-handle-lowering-hook',
    'family-contract/entity-kinds',
    'family-contract/factories',
    'family-contract/foreign-key-materialization',
    'family-contract/generated-id-column-aliases',
    'family-contract/index-naming',
    'family-contract/index-type-validation',
    'family-contract/index-types',
    'family-contract/referential-action-sql',
    'family-contract/resolve-storage-table',
    'family-contract/sql-expression',
    'family-contract/validators',
    'family-contract/value-set-derivation-hook',
    'family/control-adapter',
    'family/diff',
    'family/ir',
    'family/migration',
    'family/pack',
    'family/psl-build',
    'family/psl-infer',
    'family/runtime',
    'family/verify',
    'migration-tools/contract-snapshot-store',
    'relational-core',
    'relational-core/aggregate-descriptor-registry',
    'relational-core/codec-descriptor-registry',
    'relational-core/collection-methods',
    'relational-core/contract-free',
    'relational-core/expression',
    'relational-core/functions',
    'relational-core/index-reference',
    'relational-core/middleware',
    'relational-core/plan',
    'relational-core/query-lane-context',
    'relational-core/types',
    'schema-ir/types',
    'target/aggregates',
    'target/codec-descriptor',
    'target/codecs',
    'target/contract-free',
    'target/control',
    'target/control-tables',
    'target/data-types',
    'target/ddl',
    'target/default-normalizer',
    'target/op-factory-call',
    'target/pack',
    'target/planner',
    'target/planner-produced-sqlite-migration',
    'target/render-ops',
    'target/sql-utils',
    'target/types',
    'utils',
    'utils/abortable',
    'utils/array-equal',
    'utils/assertions',
    'utils/canonical-stringify',
    'utils/casts',
    'utils/defined',
    'utils/guards',
    'utils/hash-content',
    'utils/internal-error',
    'utils/json',
    'utils/promise',
    'utils/redact-db-url',
    'utils/result',
    'utils/simplify-deep',
    'utils/structured-error',
    'utils/suppress-idle-connection-errors',
    'utils/text',
    'utils/types',
  ]),
  mysql: new Set([
    'adapter',
    'adapter/adapter',
    'adapter/control',
    'adapter/runtime',
    'adapter/sql-renderer',
    'builder',
    'components',
    'components/authoring',
    'components/codec',
    'components/components',
    'components/control',
    'components/emission',
    'components/execution',
    'components/ir',
    'components/psl-ast',
    'components/utils',
    'contract',
    'contract/apply-specifier-default-control-policy',
    'contract/contract-validation-error',
    'contract/default-namespace',
    'contract/enum-accessor',
    'contract/hashing',
    'contract/hashing-utils',
    'contract/is-plain-record',
    'contract/resolve-domain-model',
    'contract/validate-domain',
    'contract/validate-once',
    'contract/validate-storage',
    'driver',
    'driver/control',
    'driver/runtime',
    'family-contract',
    'family-contract/authored-check-naming',
    'family-contract/canonicalization-hooks',
    'family-contract/check-expressions',
    'family-contract/codec-json-type',
    'family-contract/contract-view',
    'family-contract/data-type',
    'family-contract/data-type-support',
    'family-contract/entity-handle-lowering-hook',
    'family-contract/entity-kinds',
    'family-contract/factories',
    'family-contract/foreign-key-materialization',
    'family-contract/generated-id-column-aliases',
    'family-contract/index-naming',
    'family-contract/index-type-validation',
    'family-contract/index-types',
    'family-contract/referential-action-sql',
    'family-contract/resolve-storage-table',
    'family-contract/sql-expression',
    'family-contract/validators',
    'family-contract/value-set-derivation-hook',
    'family/control-adapter',
    'family/diff',
    'family/ir',
    'family/migration',
    'family/pack',
    'family/psl-build',
    'family/psl-infer',
    'family/runtime',
    'family/verify',
    'migration-tools/contract-snapshot-store',
    'relational-core',
    'relational-core/aggregate-descriptor-registry',
    'relational-core/codec-descriptor-registry',
    'relational-core/collection-methods',
    'relational-core/contract-free',
    'relational-core/expression',
    'relational-core/functions',
    'relational-core/index-reference',
    'relational-core/middleware',
    'relational-core/plan',
    'relational-core/query-lane-context',
    'relational-core/types',
    'schema-ir/types',
    'target/aggregates',
    'target/codec-descriptor',
    'target/codecs',
    'target/contract-free',
    'target/control',
    'target/control-tables',
    'target/data-types',
    'target/ddl',
    'target/default-normalizer',
    'target/descriptor-meta-runtime',
    'target/errors',
    'target/marker-lock',
    'target/pack',
    'target/sql-utils',
    'target/types',
    'utils',
    'utils/abortable',
    'utils/array-equal',
    'utils/assertions',
    'utils/canonical-stringify',
    'utils/casts',
    'utils/defined',
    'utils/guards',
    'utils/hash-content',
    'utils/internal-error',
    'utils/json',
    'utils/promise',
    'utils/redact-db-url',
    'utils/result',
    'utils/simplify-deep',
    'utils/structured-error',
    'utils/suppress-idle-connection-errors',
    'utils/text',
    'utils/types',
  ]),
  mariadb: new Set([
    'adapter',
    'adapter/adapter',
    'adapter/control',
    'adapter/runtime',
    'builder',
    'components',
    'components/authoring',
    'components/codec',
    'components/components',
    'components/control',
    'components/emission',
    'components/execution',
    'components/ir',
    'components/psl-ast',
    'components/utils',
    'contract',
    'contract/apply-specifier-default-control-policy',
    'contract/contract-validation-error',
    'contract/default-namespace',
    'contract/enum-accessor',
    'contract/hashing',
    'contract/hashing-utils',
    'contract/is-plain-record',
    'contract/resolve-domain-model',
    'contract/validate-domain',
    'contract/validate-once',
    'contract/validate-storage',
    'driver',
    'driver/control',
    'driver/runtime',
    'family-contract',
    'family-contract/authored-check-naming',
    'family-contract/canonicalization-hooks',
    'family-contract/check-expressions',
    'family-contract/codec-json-type',
    'family-contract/contract-view',
    'family-contract/data-type',
    'family-contract/data-type-support',
    'family-contract/entity-handle-lowering-hook',
    'family-contract/entity-kinds',
    'family-contract/factories',
    'family-contract/foreign-key-materialization',
    'family-contract/generated-id-column-aliases',
    'family-contract/index-naming',
    'family-contract/index-type-validation',
    'family-contract/index-types',
    'family-contract/referential-action-sql',
    'family-contract/resolve-storage-table',
    'family-contract/sql-expression',
    'family-contract/validators',
    'family-contract/value-set-derivation-hook',
    'family/control-adapter',
    'family/diff',
    'family/ir',
    'family/migration',
    'family/pack',
    'family/psl-build',
    'family/psl-infer',
    'family/runtime',
    'family/verify',
    'migration-tools/contract-snapshot-store',
    'relational-core',
    'relational-core/aggregate-descriptor-registry',
    'relational-core/codec-descriptor-registry',
    'relational-core/collection-methods',
    'relational-core/contract-free',
    'relational-core/expression',
    'relational-core/functions',
    'relational-core/index-reference',
    'relational-core/middleware',
    'relational-core/plan',
    'relational-core/query-lane-context',
    'relational-core/types',
    'schema-ir/types',
    'target/control',
    'target/descriptor-meta-runtime',
    'target/pack',
    'utils',
    'utils/abortable',
    'utils/array-equal',
    'utils/assertions',
    'utils/canonical-stringify',
    'utils/casts',
    'utils/defined',
    'utils/guards',
    'utils/hash-content',
    'utils/internal-error',
    'utils/json',
    'utils/promise',
    'utils/redact-db-url',
    'utils/result',
    'utils/simplify-deep',
    'utils/structured-error',
    'utils/suppress-idle-connection-errors',
    'utils/text',
    'utils/types',
  ]),
  mongo: new Set([
    'adapter',
    'adapter/control',
    'adapter/runtime',
    'components',
    'components/authoring',
    'components/codec',
    'components/components',
    'components/control',
    'components/emission',
    'components/execution',
    'components/ir',
    'components/psl-ast',
    'components/utils',
    'contract',
    'contract/apply-specifier-default-control-policy',
    'contract/contract-validation-error',
    'contract/default-namespace',
    'contract/enum-accessor',
    'contract/hashing',
    'contract/hashing-utils',
    'contract/is-plain-record',
    'contract/resolve-domain-model',
    'contract/validate-domain',
    'contract/validate-once',
    'contract/validate-storage',
    'driver',
    'driver/control',
    'driver/runtime',
    'family-contract/canonicalization-hooks',
    'family-contract/data-type',
    'family-contract/entity-kinds',
    'family/control-adapter',
    'family/ir',
    'family/migration',
    'family/pack',
    'family/runtime',
    'family/schema-verify',
    'migration-tools/contract-snapshot-store',
    'query-ast',
    'query-ast/control',
    'query-builder/contract-free',
    'target/codecs',
    'target/control',
    'target/data-types',
    'target/pack',
    'target/server-version',
    'utils',
    'utils/abortable',
    'utils/array-equal',
    'utils/assertions',
    'utils/canonical-stringify',
    'utils/casts',
    'utils/defined',
    'utils/guards',
    'utils/hash-content',
    'utils/internal-error',
    'utils/json',
    'utils/promise',
    'utils/redact-db-url',
    'utils/result',
    'utils/simplify-deep',
    'utils/structured-error',
    'utils/suppress-idle-connection-errors',
    'utils/text',
    'utils/types',
    'value/mongodb-types',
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

/** The specifier that publishes what `@prisma/orm-<facade>/<subpath>` did, or undefined when this change did not remove the path. */
export function replacementOf(facade: Facade, subpath: string): string | undefined {
  if (!REMOVED[facade].has(subpath)) return undefined;
  const [entry = '', ...rest] = subpath.split('/');
  const tail = rest.length === 0 ? '' : `/${rest.join('/')}`;
  switch (entry) {
    case 'adapter':
    case 'driver':
    case 'target':
      return `${TARGET_PACKAGE[facade]}/${entry}${facade === 'mysql' && tail === '/marker-lock' ? '/signature-lock' : tail}`;
    case 'components':
    case 'contract':
    case 'utils':
      return `@prisma/orm-framework/${entry}${tail}`;
    case 'family-contract':
      return `${familyPackage(facade)}/contract${tail === '/canonicalization-hooks' ? '/normal-form' : tail}`;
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

const SPECIFIER =
  /(['"`])@prisma\/orm-(postgres|sqlite|mysql|mariadb|mongo)\/([A-Za-z0-9_./-]+)\1/g;

/**
 * In an application, an import that takes only what one of the database package's own modules
 * re-exports goes to that module: the default alone from `target/pack` or `family/pack` (PostgreSQL
 * and MongoDB, whose `target` and `family` export the pack as their default) to `target` or
 * `family`, and `param` or `isStructuredError` alone to `runtime`. Every other import goes to the
 * platform package, which publishes the whole module.
 */
// The clause holds no further `import`, so a match starts at the statement's own keyword, not at
// the word in a comment before it.
const IMPORT =
  /(\bimport\s+(?:type\s+)?((?:(?!\bimport\b)[^'"`;])*?)\s*from\s*)(['"`])@prisma\/orm-(postgres|sqlite|mysql|mariadb|mongo)\/([A-Za-z0-9_./-]+)\3/g;

export function ownModuleOf(facade: Facade, subpath: string, clause: string): string | undefined {
  if (AUDIENCE !== 'app' || !REMOVED[facade].has(subpath)) return undefined;
  const taken = clause.trim();
  if (/^[\w$]+$/.test(taken) && FACADES_WITH_OWN_PACKS.has(facade)) {
    if (subpath === 'target/pack') return 'target';
    if (subpath === 'family/pack') return 'family';
  }
  const name = /^\{\s*([\w$]+)\s*,?\s*\}$/.exec(taken)?.[1];
  if (name === 'param' && subpath === 'relational-core/expression' && facade !== 'mongo')
    return 'runtime';
  if (name === 'isStructuredError' && subpath === 'utils/structured-error') return 'runtime';
  return undefined;
}

function ownModuleImports(source: string): string {
  return source.replace(
    IMPORT,
    (whole, head: string, clause: string, quote: string, facade: Facade, subpath: string) => {
      const own = ownModuleOf(facade, subpath, clause);
      return own === undefined ? whole : `${head}${quote}@prisma/orm-${facade}/${own}${quote}`;
    },
  );
}

export function rewrite(source: string): string {
  return ownModuleImports(source).replace(
    SPECIFIER,
    (whole, quote: string, facade: Facade, subpath: string) => {
      const replacement = replacementOf(facade, subpath);
      return replacement === undefined ? whole : `${quote}${replacement}${quote}`;
    },
  );
}

const SKIPPED_DIRECTORIES = new Set(['node_modules', 'dist', 'build']);
const SOURCE_FILE = /\.(ts|mts|cts|tsx|js|mjs|cjs|jsx)$/;

/** A test of whether git ignores a file or folder under `root`. Outside a git repository it ignores nothing, and so it does when git ignores `root` itself, which the user then named on purpose. */
function gitIgnores(root: string): (path: string) => boolean {
  const listed = spawnSync(
    'git',
    ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'],
    { cwd: root, encoding: 'utf8', maxBuffer: 2 ** 30 },
  );
  if (listed.status !== 0) return () => false;
  const ignored = new Set(
    listed.stdout
      .split('\0')
      .filter((path) => path !== '')
      .map((path) => path.replace(/\/$/, '')),
  );
  if (ignored.has('.')) return () => false;
  const bases = [root, realpathSync(root)];
  return (path) => bases.some((base) => ignored.has(relative(base, path).split(sep).join('/')));
}

function* sourceFiles(dir: string, ignored: (path: string) => boolean): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (ignored(path)) continue;
    if (entry.isDirectory()) {
      if (SKIPPED_DIRECTORIES.has(entry.name) || entry.name.startsWith('.')) continue;
      yield* sourceFiles(path, ignored);
    } else if (entry.isFile() && SOURCE_FILE.test(entry.name)) {
      yield path;
    }
  }
}

function main(): void {
  const root = resolve(process.argv[2] ?? process.cwd());
  for (const file of sourceFiles(root, gitIgnores(root))) {
    const source = readFileSync(file, 'utf8');
    const rewritten = rewrite(source);
    if (rewritten === source) continue;
    writeFileSync(file, rewritten);
    console.log(relative(root, file));
  }
}

// Node names the module by its real path, so a script reached through a symbolic link compares that.
if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
)
  main();
