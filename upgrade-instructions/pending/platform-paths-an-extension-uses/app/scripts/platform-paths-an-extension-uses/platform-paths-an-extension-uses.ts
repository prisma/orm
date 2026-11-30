#!/usr/bin/env node
/**
 * Changes each import of a path the platform packages (`@prisma/orm-framework`, `@prisma/orm-family-sql`, `@prisma/orm-target-postgres`, `@prisma/orm-toolchain`) no longer publish to a path that publishes the same names, and renames the exported names that contained "internal". Run it after the `facade-paths-an-application-uses` script, which sends some imports to these paths.
 *
 * Usage: node platform-paths-an-extension-uses.ts [project-root]
 *
 * The project root defaults to the working directory. The script walks it, skipping `node_modules`, `dist`, `build` and directories whose name starts with a dot, and rewrites each `.ts`, `.mts`, `.cts`, `.tsx`, `.js`, `.mjs`, `.cjs` and `.jsx` file in place. It prints each file it changed, then each import it could not change because no published path has its names, and a second run changes nothing.
 */
import { readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Where the names of a removed path are published now: one path for all of them, and the names that went elsewhere or nowhere (`null`). */
interface Destination {
  readonly to: string | null;
  readonly names?: Readonly<Record<string, string | null>>;
}

const FRAMEWORK = '@prisma/orm-framework';
const FAMILY = '@prisma/orm-family-sql';
const TARGET = '@prisma/orm-target-postgres';
const TOOLCHAIN = '@prisma/orm-toolchain';

const to = (path: string): Destination => ({ to: path });
const GONE: Destination = { to: null };

/**
 * Every path these packages published at release 8.0.0-rc.25 and this change removes or renames. A
 * package's own name, such as `@prisma/orm-target-postgres/target`, still exports the names of each
 * of its paths, so most removed paths go there.
 */
export const REMOVED: Readonly<Record<string, Destination>> = {
  [`${FRAMEWORK}/contract/resolve-domain-model`]: to(`${FRAMEWORK}/contract`),
  [`${FRAMEWORK}/psl-parser/tokenizer`]: GONE,
  [`${FRAMEWORK}/utils/internal-error`]: to(`${FRAMEWORK}/utils/invariant-error`),
  [`${FAMILY}/contract/authored-check-naming`]: to(`${FAMILY}/contract`),
  [`${FAMILY}/contract/factories`]: to(`${FAMILY}/contract`),
  [`${FAMILY}/contract/index-type-validation`]: to(`${FAMILY}/contract`),
  [`${FAMILY}/contract/validators`]: to(`${FAMILY}/contract`),
  [`${FAMILY}/contract-emitter`]: GONE,
  [`${FAMILY}/contract-psl/attribute-specs`]: GONE,
  [`${FAMILY}/contract-psl/default-table-name`]: GONE,
  [`${FAMILY}/contract-psl/diagnostics`]: GONE,
  [`${FAMILY}/relational-core/functions`]: {
    to: null,
    names: {
      createFunctions: `${FAMILY}/builder/runtime`,
      BooleanCodecType: `${FAMILY}/builder/types`,
      Functions: `${FAMILY}/builder/types`,
      Subquery: `${FAMILY}/builder/types`,
    },
  },
  [`${FAMILY}/relational-core/middleware`]: to(`${FAMILY}/relational-core`),
  [`${TARGET}/adapter/sql-renderer`]: to(`${TARGET}/adapter`),
  [`${TARGET}/adapter/types`]: to(`${TARGET}/adapter`),
  [`${TARGET}/target/aggregates`]: to(`${TARGET}/target`),
  [`${TARGET}/target/contract-free`]: to(`${TARGET}/target`),
  [`${TARGET}/target/data-transform`]: to(`${TARGET}/target`),
  [`${TARGET}/target/ddl`]: {
    to: `${TARGET}/target`,
    names: { RlsPolicyOperation: `${TARGET}/target/types` },
  },
  [`${TARGET}/target/default-normalizer`]: to(`${TARGET}/target`),
  [`${TARGET}/target/diff-database-schema`]: to(`${TARGET}/target`),
  [`${TARGET}/target/errors`]: to(`${TARGET}/target`),
  [`${TARGET}/target/issue-planner`]: to(`${TARGET}/target`),
  [`${TARGET}/target/marker-lock`]: to(`${TARGET}/target`),
  [`${TARGET}/target/native-type-normalizer`]: to(`${TARGET}/target`),
  [`${TARGET}/target/op-factory-call`]: to(`${TARGET}/target`),
  [`${TARGET}/target/planner`]: to(`${TARGET}/target`),
  [`${TARGET}/target/planner-ddl-builders`]: to(`${TARGET}/target`),
  [`${TARGET}/target/planner-identity-values`]: to(`${TARGET}/target`),
  [`${TARGET}/target/planner-produced-postgres-migration`]: to(`${TARGET}/target`),
  [`${TARGET}/target/planner-schema-lookup`]: to(`${TARGET}/target`),
  [`${TARGET}/target/planner-sql-checks`]: to(`${TARGET}/target`),
  [`${TARGET}/target/render-ops`]: to(`${TARGET}/target`),
  [`${TARGET}/target/render-typescript`]: to(`${TARGET}/target`),
  [`${TARGET}/target/schema-ir-annotations`]: to(`${TARGET}/target`),
  [`${TOOLCHAIN}/cli/control-api/testing`]: GONE,
  [`${TOOLCHAIN}/cli/init-output`]: GONE,
  [`${TOOLCHAIN}/emitter/type-expression-safety`]: GONE,
  [`${TOOLCHAIN}/migration-tools/constants`]: to(`${TOOLCHAIN}/migration-tools`),
  [`${TOOLCHAIN}/migration-tools/contract-snapshot-store`]: to(`${TOOLCHAIN}/migration-tools`),
  [`${TOOLCHAIN}/migration-tools/errors`]: to(`${TOOLCHAIN}/migration-tools`),
  [`${TOOLCHAIN}/migration-tools/graph`]: to(`${TOOLCHAIN}/migration-tools`),
  [`${TOOLCHAIN}/migration-tools/metadata`]: to(`${TOOLCHAIN}/migration-tools`),
  [`${TOOLCHAIN}/migration-tools/migration-graph`]: to(`${TOOLCHAIN}/migration-tools`),
  [`${TOOLCHAIN}/migration-tools/ref-resolution`]: to(`${TOOLCHAIN}/migration-tools`),
  // The names inside this repository, for extensions developed in it.
  '@internal/utils/internal-error': to('@internal/utils/invariant-error'),
  '@internal/contract/internal/format-version': to('@internal/contract/stored-format'),
};

/** The exported names that contained "internal", and their new names. */
export const RENAMED: Readonly<Record<string, string>> = {
  InternalError: 'InvariantError',
  isInternalError: 'isInvariantError',
  isPrismaInternalError: 'isPrismaInvariantError',
  PreparedStatementInternals: 'LoweredPreparedStatement',
  SqlParamRefMutatorInternal: 'SqlRuntimeParamRefMutator',
  MongoParamRefMutatorInternal: 'MongoRuntimeParamRefMutator',
  SupabaseInternalDb: 'SupabaseSchemasDb',
};

/** `isPrismaInternalError` is the marker field of `InternalError`, so code that uses the class reads it under its new name. */
const RENAMED_WITH: Readonly<Record<string, readonly string[]>> = {
  InternalError: ['isPrismaInternalError'],
  isInternalError: ['isPrismaInternalError'],
};

const PRISMA_MODULE = /^@(?:prisma\/orm-|internal\/)/;

const NAMED =
  /\b(import|export)(\s+type)?(\s*)\{([^{}]*)\}(\s*)from(\s*)(['"])(@(?:prisma\/orm-|internal\/)[A-Za-z0-9_./-]+)\7/g;

const ANY_FROM =
  /\b(?:import|export)\b(?:(?!\bimport\b)[^'"`;])*?\bfrom\s*(['"])(@(?:prisma\/orm-|internal\/)[A-Za-z0-9_./-]+)\1/g;

const SPECIFIER = /(['"`])(@(?:prisma\/orm-|internal\/)[A-Za-z0-9_./-]+)\1/g;

interface Element {
  readonly text: string;
  readonly name: string;
}

function elementsOf(clause: string): Element[] {
  return clause
    .split(',')
    .map((text) => text.trim())
    .filter((text) => text !== '')
    .map((text) => ({ text, name: /^(?:type\s+)?([\w$]+)/.exec(text)?.[1] ?? text }));
}

/** The destination of one imported name, `undefined` when it stays where it is. */
function destinationOf(destination: Destination, name: string): string | null {
  const own = destination.names?.[name];
  return own === undefined ? destination.to : own;
}

export interface Rewritten {
  readonly source: string;
  /** Each import whose names no published path has: the specifier and those names. */
  readonly left: readonly string[];
}

function splitNamedImports(source: string, left: string[]): string {
  return source.replace(
    NAMED,
    (
      whole: string,
      keyword: string,
      type: string | undefined,
      space: string,
      clause: string,
      beforeFrom: string,
      afterFrom: string,
      quote: string,
      specifier: string,
    ) => {
      const destination = REMOVED[specifier];
      if (destination === undefined || destination.names === undefined) return whole;
      const groups = new Map<string, Element[]>();
      const stays: Element[] = [];
      for (const element of elementsOf(clause)) {
        const target = destinationOf(destination, element.name);
        if (target === null) stays.push(element);
        else groups.set(target, [...(groups.get(target) ?? []), element]);
      }
      const statement = (elements: readonly Element[], path: string) =>
        `${keyword}${type ?? ''}${space}{ ${elements.map((element) => element.text).join(', ')} }${beforeFrom}from${afterFrom}${quote}${path}${quote}`;
      const statements = [...groups].map(([path, elements]) => statement(elements, path));
      if (stays.length > 0) {
        left.push(`${specifier}: ${stays.map((element) => element.name).join(', ')}`);
        statements.push(statement(stays, specifier));
      }
      return statements.join(';\n');
    },
  );
}

function namesToRename(source: string): Set<string> {
  const renamed = new Set<string>();
  for (const match of source.matchAll(NAMED)) {
    for (const { name } of elementsOf(match[4] ?? '')) {
      if (RENAMED[name] === undefined) continue;
      renamed.add(name);
      for (const companion of RENAMED_WITH[name] ?? []) renamed.add(companion);
    }
  }
  return renamed;
}

export function rewrite(source: string): Rewritten {
  const left: string[] = [];
  const renamed = namesToRename(source);
  let result = splitNamedImports(source, left);
  for (const match of result.matchAll(ANY_FROM)) {
    const specifier = match[2] ?? '';
    const destination = REMOVED[specifier];
    if (destination?.to === null && destination.names === undefined)
      left.push(`${specifier}: every name`);
  }
  result = result.replace(SPECIFIER, (whole, quote: string, specifier: string) => {
    const destination = REMOVED[specifier];
    if (destination === undefined || destination.to === null || !PRISMA_MODULE.test(specifier))
      return whole;
    return `${quote}${destination.to}${quote}`;
  });
  for (const name of renamed) {
    result = result.replace(new RegExp(`(?<![\\w$])${name}(?![\\w$])`, 'g'), RENAMED[name] ?? name);
  }
  return { source: result, left: [...new Set(left)] };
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
  const leftovers: string[] = [];
  for (const file of sourceFiles(root)) {
    const source = readFileSync(file, 'utf8');
    const { source: rewritten, left } = rewrite(source);
    for (const entry of left) leftovers.push(`${relative(root, file)}: ${entry}`);
    if (rewritten === source) continue;
    writeFileSync(file, rewritten);
    console.log(relative(root, file));
  }
  if (leftovers.length === 0) return;
  console.log('Not changed: no published path exports these names. The guide says what to do.');
  for (const entry of leftovers) console.log(`  ${entry}`);
}

// Node names the module by its real path, so a script reached through a symbolic link compares that.
if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
)
  main();
