#!/usr/bin/env node
/**
 * Rewrites the type names renamed during the release candidates, which are no longer accepted, to the names that replaced them. Each new name gives the same codec, so the contract does not change.
 *
 * On PostgreSQL: `SmallInt`, `BigIntNumber`, `Numeric`, `UnboundedInt`, `Real`, `VarChar` and `VarBit` become `Int2`, `Int8Number`, `NumericString`, `NumericBigInt`, `Float4`, `Varchar` and `Varbit`. On SQLite: `BigIntNumber` becomes `IntegerNumber`. On MongoDB: `Int64` becomes `Int64BigInt`. On every SQL target: `sql.String` becomes `sql.Varchar`.
 *
 * A `.prisma` file is a schema of the target its nearest `prisma.config.*` at or above its folder imports, such as `@prisma/orm-postgres`. So is any file such a config names as its `contract`, whatever its extension, except a TypeScript or JavaScript contract, such as `.ts`, `.mts` or `.js`. A schema with a `datasource` block, which is a Prisma 6 or Prisma 7 schema, and one a config reads with `prisma6Schema(...)` or `prisma7Schema(...)` are left alone. In a schema, a field, value object member or `types {}` alias written with an old name is rewritten, keeping its arguments and attributes. A TypeScript or JavaScript file is a contract of a target when it imports that target's contract builder entry; in it, a call of an old name on `type`, or on a name `type` is imported or destructured as, is rewritten.
 *
 * A schema that declares a model, type or enum with an old name, in any of its files, keeps that name, because it names the declaration there. The script prints one line per file it changes, and one line per name it leaves for that reason.
 *
 * Usage: node rename-removed-type-names.ts [file or directory ...]
 *
 * The paths default to the working directory, which is also where the script looks for `prisma.config.*` files. In a directory it reads every file outside `node_modules`, `.git`, `dist` and `build`.
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

type Target = 'postgres' | 'sqlite' | 'mysql' | 'mongo';

const SQL_RENAMES = { 'sql.String': 'sql.Varchar' } as const;
const RENAMES: Readonly<Record<Target, Readonly<Record<string, string>>>> = {
  postgres: {
    SmallInt: 'Int2',
    BigIntNumber: 'Int8Number',
    Numeric: 'NumericString',
    UnboundedInt: 'NumericBigInt',
    Real: 'Float4',
    VarChar: 'Varchar',
    VarBit: 'Varbit',
    ...SQL_RENAMES,
  },
  sqlite: { BigIntNumber: 'IntegerNumber', ...SQL_RENAMES },
  mysql: SQL_RENAMES,
  mongo: { Int64: 'Int64BigInt' },
};

const SKIPPED_DIRECTORIES = new Set(['node_modules', '.git', 'dist', 'build']);
const CONFIG_FILE = /^prisma\.config\.(?:[cm]?ts|[cm]?js)$/;
const SOURCE_FILE = /\.(?:[cm]?ts|tsx|[cm]?js|jsx)$/;
const TARGET_ENTRY = /['"]@prisma\/orm-(postgres|sqlite|mysql|mariadb|mongo)(?:\/[\w/-]*)?['"]/;
const CONTRACT_PATH = /\bcontract\s*:\s*['"]([^'"]+)['"]/g;
const EARLIER_SCHEMA_PATH = /\bprisma[67]Schema\s*\(\s*['"]([^'"]+)['"]/g;
const DATASOURCE_BLOCK = /(?:^|\n)[ \t]*datasource[ \t]+\w+[ \t]*\{/;
const BUILDER_IMPORT =
  /['"](?:@prisma\/orm-(postgres|sqlite|mysql|mariadb|mongo)|@internal\/(postgres|sqlite|mysql|mongo))\/contract-builder['"]/;
const TYPE_ALIASES = /(?<![\w$])type\s*(?:as|:)\s*([A-Za-z_$][\w$]*)/g;

const escaped = (text: string) => text.replace(/[.$]/g, '\\$&');

function targetOf(entry: string | undefined): Target | undefined {
  if (entry === 'mariadb') return 'mysql';
  return entry === 'postgres' || entry === 'sqlite' || entry === 'mysql' || entry === 'mongo'
    ? entry
    : undefined;
}

function filesUnder(path: string): string[] {
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) {
      return SKIPPED_DIRECTORIES.has(entry.name) ? [] : filesUnder(join(path, entry.name));
    }
    return entry.isFile() ? [join(path, entry.name)] : [];
  });
}

/** Whether a file is `path`, or one a glob `path` names, as the CLI expands a `contract` glob: `*` and `?` within a folder, `**` across folders, `{a,b}` for either. */
function pathMatcher(path: string): (file: string) => boolean {
  if (!/[*?{]/.test(path)) return (file) => file === path;
  const glob = path.split(sep).join('/');
  let source = '';
  for (let index = 0; index < glob.length; index += 1) {
    const char = glob[index] ?? '';
    if (glob.startsWith('**/', index)) {
      source += '(?:.*/)?';
      index += 2;
    } else if (glob.startsWith('**', index)) {
      source += '.*';
      index += 1;
    } else if (char === '*') source += '[^/]*';
    else if (char === '?') source += '[^/]';
    else if (char === '{') source += '(?:';
    else if (char === '}') source += ')';
    else if (char === ',') source += '|';
    else source += char.replace(/[.+^$()|[\]\\]/g, '\\$&');
  }
  const pattern = new RegExp(`^${source}$`);
  return (file) => pattern.test(file.split(sep).join('/'));
}

interface Config {
  readonly dir: string;
  readonly target: Target | undefined;
}

interface Configs {
  readonly configs: readonly Config[];
  readonly named: ReadonlyArray<{ readonly matches: (file: string) => boolean } & Config>;
  readonly earlier: ReadonlySet<string>;
}

function readConfigs(root: string): Configs {
  const configs: Config[] = [];
  const named: ({ matches: (file: string) => boolean } & Config)[] = [];
  const earlier = new Set<string>();
  for (const file of filesUnder(root)) {
    if (!CONFIG_FILE.test(file.split(sep).at(-1) ?? '')) continue;
    const text = readFileSync(file, 'utf8');
    const dir = dirname(file);
    const target = targetOf(TARGET_ENTRY.exec(text)?.[1]);
    configs.push({ dir, target });
    if (target === undefined) continue;
    for (const [, path = ''] of text.matchAll(CONTRACT_PATH)) {
      if (SOURCE_FILE.test(path)) continue;
      named.push({ matches: pathMatcher(resolve(dir, path)), dir, target });
    }
    for (const [, path = ''] of text.matchAll(EARLIER_SCHEMA_PATH)) earlier.add(resolve(dir, path));
  }
  return { configs, named, earlier };
}

/** The config whose schema `file` is part of, or `undefined` when it is no Prisma 8 schema of a known target. A schema's files share it, so a declaration one file makes is seen from every other. */
function schemaConfigOf(file: string, configs: Configs): Config | undefined {
  if (configs.earlier.has(file)) return undefined;
  const namedBy = configs.named.find((entry) => entry.matches(file));
  if (namedBy !== undefined) return namedBy;
  const nearest = configs.configs
    .filter((config) => file.startsWith(`${config.dir}${sep}`))
    .sort((a, b) => b.dir.length - a.dir.length)[0];
  return nearest?.target === undefined ? undefined : nearest;
}

/** The old names each schema declares as its own model, type or enum, by its config's folder. */
function declaredNames(
  schemaFiles: readonly string[],
  configs: Configs,
): ReadonlyMap<string, ReadonlySet<string>> {
  const declared = new Map<string, Set<string>>();
  for (const file of schemaFiles) {
    const config = schemaConfigOf(file, configs);
    if (config?.target === undefined) continue;
    const text = readFileSync(file, 'utf8');
    if (DATASOURCE_BLOCK.test(text)) continue;
    const names = declared.get(config.dir) ?? new Set<string>();
    for (const name of Object.keys(RENAMES[config.target])) {
      if (
        new RegExp(
          `(?:^|\\n)[ \\t]*(?:model|type|enum|view)[ \\t]+${escaped(name)}[ \\t]*\\{`,
        ).test(text)
      ) {
        names.add(name);
      }
    }
    declared.set(config.dir, names);
  }
  return declared;
}

interface Rewrite {
  readonly text: string;
  readonly count: number;
  readonly left: readonly string[];
}

function rewriteSchema(text: string, target: Target, declared: ReadonlySet<string>): Rewrite {
  if (DATASOURCE_BLOCK.test(text)) return { text, count: 0, left: [] };
  let count = 0;
  const left: string[] = [];
  let rewritten = text;
  for (const [name, replacement] of Object.entries(RENAMES[target])) {
    const written = new RegExp(
      `^([ \\t]+[A-Za-z_]\\w*[ \\t]+(?:=[ \\t]*)?)${escaped(name)}(?![\\w$.])`,
      'gm',
    );
    if (declared.has(name)) {
      if (written.test(rewritten)) {
        left.push(`${name} names the ${name} this schema declares, so the script leaves it`);
      }
      continue;
    }
    rewritten = rewritten.replace(written, (_whole, before: string) => {
      count += 1;
      return `${before}${replacement}`;
    });
  }
  return { text: rewritten, count, left };
}

function rewriteContract(text: string): Rewrite {
  const imported = BUILDER_IMPORT.exec(text);
  const target = targetOf(imported?.[1] ?? imported?.[2]);
  if (target === undefined || target === 'mongo') return { text, count: 0, left: [] };
  const receivers = ['type', ...[...text.matchAll(TYPE_ALIASES)].map(([, name = '']) => name)];
  const receiver = [...new Set(receivers)].map(escaped).join('|');
  let count = 0;
  let rewritten = text;
  for (const [name, replacement] of Object.entries(RENAMES[target])) {
    const path = name.split('.').map(escaped).join('\\s*\\.\\s*');
    const call = new RegExp(`(?<![\\w$])((?:${receiver})\\s*\\.\\s*)${path}(\\s*\\()`, 'g');
    rewritten = rewritten.replace(call, (_whole, before: string, after: string) => {
      count += 1;
      return `${before}${replacement}${after}`;
    });
  }
  return { text: rewritten, count, left: [] };
}

const root = process.cwd();
const configs = readConfigs(root);
const isSchemaFile = (file: string) =>
  file.endsWith('.prisma') || configs.named.some((entry) => entry.matches(file));
const declared = declaredNames(filesUnder(root).filter(isSchemaFile), configs);
const paths = process.argv.slice(2);
const files = (paths.length === 0 ? [root] : paths.map((path) => resolve(root, path))).flatMap(
  filesUnder,
);

let changed = 0;
for (const file of [...new Set(files)].sort()) {
  const isSchema = isSchemaFile(file);
  if (!isSchema && !SOURCE_FILE.test(file)) continue;
  const config = isSchema ? schemaConfigOf(file, configs) : undefined;
  if (isSchema && config?.target === undefined) continue;
  const text = readFileSync(file, 'utf8');
  const result =
    config?.target === undefined
      ? rewriteContract(text)
      : rewriteSchema(text, config.target, declared.get(config.dir) ?? new Set());
  const name = relative(root, file);
  if (result.count > 0) {
    writeFileSync(file, result.text);
    changed += 1;
    const what = isSchema ? 'type name' : 'type helper call';
    console.log(`${name}: rewrote ${result.count} ${what}${result.count === 1 ? '' : 's'}.`);
  }
  for (const line of result.left) console.log(`${name}: ${line}.`);
}
console.log(`Changed ${changed} file${changed === 1 ? '' : 's'}.`);
