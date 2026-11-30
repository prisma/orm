#!/usr/bin/env node
/**
 * Changes each import of a path the platform packages (`@prisma/orm-framework`, `@prisma/orm-family-sql`, `@prisma/orm-target-postgres`, `@prisma/orm-toolchain`) no longer publish to a published path that exports the same declaration, and renames the exported names that contained "internal". Most names of a removed path are no longer published anywhere; the script leaves each import of them and lists it. Run it after the `facade-paths-an-application-uses` script, which sends some imports to these paths.
 *
 * Usage: node platform-paths-an-extension-uses.ts [project-root]
 *
 * The project root defaults to the working directory. The script walks it, skipping `node_modules`, `dist`, `build` and directories whose name starts with a dot, and rewrites each `.ts`, `.mts`, `.cts`, `.tsx`, `.js`, `.mjs`, `.cjs` and `.jsx` file in place. It prints each file it changed, then, under `Not changed:`, each import it could not rewrite and each file whose own exports it left under an old name. A second run changes nothing.
 */
import { readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Where the names of a removed path are published now: one path for all of them, or, by name, the few that are; a name with no entry is published nowhere. */
interface Destination {
  readonly to: string | null;
  readonly names?: Readonly<Record<string, string>>;
}

const to = (path: string): Destination => ({ to: path });
const GONE: Destination = { to: null };

/**
 * Every path these packages published at release 8.0.0-rc.25 and this change removes or renames. A
 * name goes only to a path that exports the same declaration.
 */
export const REMOVED: Readonly<Record<string, Destination>> = {
  '@prisma/orm-framework/contract/resolve-domain-model': to('@prisma/orm-framework/contract/types'),
  '@prisma/orm-framework/psl-parser/tokenizer': GONE,
  '@prisma/orm-framework/utils/internal-error': to('@prisma/orm-framework/utils/invariant-error'),
  '@prisma/orm-family-sql/contract/authored-check-naming': GONE,
  '@prisma/orm-family-sql/contract/factories': GONE,
  '@prisma/orm-family-sql/contract/index-type-validation': GONE,
  '@prisma/orm-family-sql/contract/validators': {
    to: null,
    names: {
      checkSqlDefaultText: '@prisma/orm-family-sql/family/control',
    },
  },
  '@prisma/orm-family-sql/contract-emitter': GONE,
  '@prisma/orm-family-sql/contract-psl/attribute-specs': GONE,
  '@prisma/orm-family-sql/contract-psl/default-table-name': GONE,
  '@prisma/orm-family-sql/contract-psl/diagnostics': GONE,
  '@prisma/orm-family-sql/relational-core/functions': {
    to: null,
    names: {
      BooleanCodecType: '@prisma/orm-family-sql/builder/types',
      createFunctions: '@prisma/orm-family-sql/builder/runtime',
      Functions: '@prisma/orm-family-sql/builder/types',
      Subquery: '@prisma/orm-family-sql/builder/types',
    },
  },
  '@prisma/orm-family-sql/relational-core/middleware': to('@prisma/orm-family-sql/relational-core'),
  '@prisma/orm-target-postgres/adapter/sql-renderer': GONE,
  '@prisma/orm-target-postgres/adapter/types': {
    to: null,
    names: {
      PostgresCodecRegistry: '@prisma/orm-target-postgres/target/codecs',
      PostgresContract: '@prisma/orm-target-postgres/target/types',
    },
  },
  '@prisma/orm-target-postgres/target/aggregates': GONE,
  '@prisma/orm-target-postgres/target/contract-free': GONE,
  '@prisma/orm-target-postgres/target/data-transform': GONE,
  '@prisma/orm-target-postgres/target/ddl': {
    to: null,
    names: {
      RlsPolicyOperation: '@prisma/orm-target-postgres/target/rls-canonicalize',
    },
  },
  '@prisma/orm-target-postgres/target/default-normalizer': GONE,
  '@prisma/orm-target-postgres/target/diff-database-schema': GONE,
  '@prisma/orm-target-postgres/target/errors': GONE,
  '@prisma/orm-target-postgres/target/issue-planner': GONE,
  '@prisma/orm-target-postgres/target/marker-lock': GONE,
  '@prisma/orm-target-postgres/target/native-type-normalizer': GONE,
  '@prisma/orm-target-postgres/target/op-factory-call': GONE,
  '@prisma/orm-target-postgres/target/planner': GONE,
  '@prisma/orm-target-postgres/target/planner-ddl-builders': GONE,
  '@prisma/orm-target-postgres/target/planner-identity-values': GONE,
  '@prisma/orm-target-postgres/target/planner-produced-postgres-migration': GONE,
  '@prisma/orm-target-postgres/target/planner-schema-lookup': GONE,
  '@prisma/orm-target-postgres/target/planner-sql-checks': GONE,
  '@prisma/orm-target-postgres/target/render-ops': GONE,
  '@prisma/orm-target-postgres/target/render-typescript': GONE,
  '@prisma/orm-target-postgres/target/schema-ir-annotations': GONE,
  '@prisma/orm-toolchain/cli/control-api/testing': GONE,
  '@prisma/orm-toolchain/cli-telemetry/sender': GONE,
  '@prisma/orm-toolchain/cli/init-output': GONE,
  '@prisma/orm-toolchain/emitter/type-expression-safety': GONE,
  '@prisma/orm-toolchain/migration-tools/constants': GONE,
  '@prisma/orm-toolchain/migration-tools/contract-snapshot-store': GONE,
  '@prisma/orm-toolchain/migration-tools/errors': GONE,
  '@prisma/orm-toolchain/migration-tools/graph': GONE,
  '@prisma/orm-toolchain/migration-tools/metadata': GONE,
  '@prisma/orm-toolchain/migration-tools/migration-graph': GONE,
  '@prisma/orm-toolchain/migration-tools/ref-resolution': GONE,
};

/** The exported names that contained "internal", and their new names. */
export const RENAMED: Readonly<Record<string, string>> = {
  InternalError: 'InvariantError',
  isInternalError: 'isInvariantError',
  PreparedStatementInternals: 'LoweredPreparedStatement',
  SqlParamRefMutatorInternal: 'SqlRuntimeParamRefMutator',
  MongoParamRefMutatorInternal: 'MongoRuntimeParamRefMutator',
  SupabaseInternalDb: 'SupabaseSchemasDb',
  SupabaseExtensionContract: 'SupabaseSchemasContract',
};

/** The field an `InvariantError` carries so code can recognise it without importing the class. Only Prisma spells it this way, so it is renamed in every file. */
const MARKER = /(?<![\w$])isPrismaInternalError(?![\w$])/g;

/** A check of an error's name against the old class name, such as `error.name === 'InternalError'`. */
const NAME_CHECK =
  /(\.name\s*[!=]==?\s*)(['"`])InternalError\2|(['"`])InternalError\3(\s*[!=]==?\s*[\w$.?]*\.name\b)/g;

const SPECIFIER = /(['"`])(@prisma\/orm-[A-Za-z0-9_./-]+)\1/g;

const COMMENT = String.raw`\/\*[\s\S]*?\*\/|\/\/[^\n]*`;
const CLAUSE = String.raw`\{((?:${COMMENT}|[^{}])*)\}`;
const FROM = String.raw`\s*from\s*(['"])(@prisma\/orm-[A-Za-z0-9_./-]+)`;

/** `import [type] [default,] { … } from '…'` and `export [type] { … } from '…'`. */
const NAMED = new RegExp(
  String.raw`\b(import|export)(\s+type)?(\s+[\w$]+\s*,)?(\s*)${CLAUSE}(\s*)${FROM}\7`,
  'g',
);

/** `import * as ns from '…'` and `export * [as ns] from '…'`. */
const STAR = new RegExp(
  String.raw`\b(?:import(?:\s+type)?\s+(?:[\w$]+\s*,\s*)?\*\s*as\s+([\w$]+)|export(?:\s+type)?\s+\*(?:\s+as\s+[\w$]+)?)${FROM}\2`,
  'g',
);

interface Element {
  readonly text: string;
  readonly name: string;
}

function elementsOf(clause: string): Element[] {
  return clause
    .replace(new RegExp(COMMENT, 'g'), '')
    .split(',')
    .map((text) => text.trim())
    .filter((text) => text !== '')
    .map((text) => ({ text, name: /^(?:type\s+)?([\w$]+)/.exec(text)?.[1] ?? text }));
}

function destinationOf(destination: Destination, name: string): string | null {
  return destination.names?.[name] ?? destination.to;
}

export interface Rewritten {
  readonly source: string;
  /** What the script could not rewrite, one line each. */
  readonly left: readonly string[];
}

/** An element of an `export { … } from` clause, renamed so the file keeps exporting the name it did. */
function keepExportedName(element: Element): string {
  const renamed = RENAMED[element.name];
  if (renamed === undefined) return element.text;
  const type = /^type\s+/.test(element.text) ? 'type ' : '';
  const alias = /\sas\s+([\w$]+)$/.exec(element.text)?.[1] ?? element.name;
  return `${type}${renamed} as ${alias}`;
}

function rewriteNamed(source: string, left: string[], renamed: Set<string>): string {
  return source.replace(
    NAMED,
    (
      whole: string,
      keyword: string,
      type: string | undefined,
      defaultBinding: string | undefined,
      space: string,
      clause: string,
      beforeFrom: string,
      quote: string,
      specifier: string,
    ) => {
      const elements = elementsOf(clause);
      const destination: Destination | undefined = REMOVED[specifier];
      if (keyword === 'export') {
        const kept = elements.filter((element) => RENAMED[element.name] !== undefined);
        if (kept.length > 0)
          left.push(
            `${specifier}: this file re-exports ${kept.map((element) => element.name).join(', ')} under the old name; rename it where the project imports it`,
          );
      } else {
        for (const element of elements)
          if (RENAMED[element.name] !== undefined) renamed.add(element.name);
      }
      const reexportsRenamed =
        keyword === 'export' && elements.some((element) => RENAMED[element.name] !== undefined);
      const splits =
        destination !== undefined && (destination.to === null || destination.names !== undefined);
      if (!splits && !reexportsRenamed) return whole;
      const textOf = (element: Element) =>
        keyword === 'export' ? keepExportedName(element) : element.text;
      const groups = new Map<string, Element[]>();
      const stays: Element[] = [];
      for (const element of elements) {
        const target =
          destination === undefined ? specifier : destinationOf(destination, element.name);
        if (target === null) stays.push(element);
        else groups.set(target, [...(groups.get(target) ?? []), element]);
      }
      const statement = (elementsHere: readonly Element[], path: string, withDefault: boolean) =>
        `${keyword}${type ?? ''}${withDefault ? (defaultBinding ?? '') : ''}${space}{ ${elementsHere.map(textOf).join(', ')} }${beforeFrom}from ${quote}${path}${quote}`;
      const statements: string[] = [];
      if (stays.length > 0 || (defaultBinding !== undefined && groups.size === 0)) {
        left.push(
          `${specifier}: ${stays.map((element) => element.name).join(', ') || 'the default export'}, which no published path exports`,
        );
        statements.push(statement(stays, specifier, true));
      }
      let first = statements.length === 0;
      for (const [path, elementsHere] of groups) {
        statements.push(statement(elementsHere, path, first));
        first = false;
      }
      return statements.join(';\n');
    },
  );
}

function rewriteStars(source: string, left: string[], namespaces: string[]): string {
  return source.replace(
    STAR,
    (whole: string, namespace: string | undefined, quote: string, specifier: string) => {
      const destination = REMOVED[specifier];
      if (destination === undefined) return whole;
      if (destination.to === null || destination.names !== undefined) {
        left.push(
          `${specifier}: a namespace import or \`export *\`, whose names are not all published on one path`,
        );
        return whole;
      }
      if (namespace !== undefined) namespaces.push(namespace);
      return whole.replace(`${quote}${specifier}${quote}`, `${quote}${destination.to}${quote}`);
    },
  );
}

function renameNamespaceMembers(source: string, namespaces: readonly string[]): string {
  let result = source;
  for (const namespace of namespaces)
    for (const [old, renamed] of Object.entries(RENAMED))
      result = result.replace(
        new RegExp(`(?<![\\w$])${namespace}\\.${old}(?![\\w$])`, 'g'),
        `${namespace}.${renamed}`,
      );
  return result;
}

export function rewrite(source: string): Rewritten {
  const left: string[] = [];
  const renamed = new Set<string>();
  let result = rewriteNamed(source, left, renamed);
  const namespaces: string[] = [];
  result = renameNamespaceMembers(rewriteStars(result, left, namespaces), namespaces);
  result = result.replace(SPECIFIER, (whole: string, quote: string, specifier: string) => {
    const destination = REMOVED[specifier];
    if (destination === undefined) return whole;
    if (destination.to === null || destination.names !== undefined) {
      if (!left.some((entry) => entry.startsWith(`${specifier}: `)))
        left.push(
          destination.to === null && destination.names === undefined
            ? `${specifier}: no published path exports its names`
            : `${specifier}: an import the script cannot split by name`,
        );
      return whole;
    }
    return `${quote}${destination.to}${quote}`;
  });
  for (const name of renamed) {
    if (
      new RegExp(
        String.raw`\bexport\s+(?:type\s+)?\{[^}]*(?<![\w$])${name}(?![\w$])[^}]*\}(?!\s*from)`,
      ).test(result)
    )
      left.push(
        `${name}: this file exports it, and the script renamed it to ${RENAMED[name]}; rename it where the project imports it`,
      );
    result = result.replace(new RegExp(`(?<![\\w$])${name}(?![\\w$])`, 'g'), RENAMED[name] ?? name);
  }
  result = result
    .replace(MARKER, 'isPrismaInvariantError')
    .replace(NAME_CHECK, (_whole, before, quoteA, quoteB, after) =>
      before !== undefined
        ? `${before}${quoteA}InvariantError${quoteA}`
        : `${quoteB}InvariantError${quoteB}${after}`,
    );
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
  console.log('Not changed: the guide says what to do with each of these.');
  for (const entry of leftovers) console.log(`  ${entry}`);
}

// Node names the module by its real path, so a script reached through a symbolic link compares that.
if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
)
  main();
