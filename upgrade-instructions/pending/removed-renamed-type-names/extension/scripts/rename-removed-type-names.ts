#!/usr/bin/env node
/**
 * Rewrites the type names renamed during the release candidates, which are no longer accepted, to the names that replaced them. Each new name gives the same codec, so the contract does not change.
 *
 * On PostgreSQL: `SmallInt`, `BigIntNumber`, `Numeric`, `UnboundedInt`, `Real`, `VarChar` and `VarBit` become `Int2`, `Int8Number`, `NumericString`, `NumericBigInt`, `Float4`, `Varchar` and `Varbit`. On SQLite: `BigIntNumber` becomes `IntegerNumber`. On MongoDB: `Int64` becomes `Int64BigInt`. On every SQL target: `sql.String` becomes `sql.Varchar`.
 *
 * A `.prisma` file is a schema of the target its nearest `prisma.config.*` at or above its folder imports, such as `@prisma/orm-postgres`. So is any file such a config names as its `contract`, or as the `path` of its contract entry, whatever its extension, except a TypeScript or JavaScript contract, such as `.ts`, `.mts` or `.js`. A schema with a `datasource` block, which is a Prisma 6 or Prisma 7 schema, and every file in what a config reads with `prisma6Schema(...)` or `prisma7Schema(...)`, a file or a folder, are left alone. In a schema, a field, value object member or `types {}` alias written with an old name is rewritten, keeping its arguments and attributes, whether or not the line is indented. A TypeScript or JavaScript file is a contract of a target when it imports that target's contract builder entry; in it, a call of an old name on `type`, or on a name `type` is imported or destructured as, is rewritten, and a call inside a string or a comment is left as it is.
 *
 * A schema that declares a model, type or enum with an old name, or a `types {}` alias of that name, in any schema file under its config's folder, keeps that name, because it names the declaration there. An alias of the same name whose base is the old type, such as `Real = Real`, keeps its name and gets the new base, `Real = Float4`. The script prints one line per file it changes, and one line per name it leaves for that reason.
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
const CONTRACT_PATH = /\bcontract\s*:\s*(?:\{[^}]*?\bpath\s*:\s*)?['"]([^'"]+)['"]/g;
const EARLIER_SCHEMA_PATH = /\bprisma[67]Schema\s*\(\s*['"]([^'"]+)['"]/g;
const DATASOURCE_BLOCK = /(?:^|\n)[ \t]*datasource[ \t]+\w+[ \t]*\{/;
const BUILDER_IMPORT =
  /['"](?:@prisma\/orm-(postgres|sqlite|mysql|mariadb|mongo)|@internal\/(postgres|sqlite|mysql|mongo))\/contract-builder['"]/;
const IMPORTED_TYPE_ALIAS = /\bimport\s*\{[^}]*?(?<![\w$])type\s+as\s+([A-Za-z_$][\w$]*)/g;
const DESTRUCTURED_TYPE_ALIAS =
  /\{[^{}]*?(?<![\w$])type\s*:\s*([A-Za-z_$][\w$]*)[^{}]*\}\s*(?:\)\s*=>|=(?![=>]))/g;
const TYPES_BLOCK = /(?:^|\n)[ \t]*types[ \t]*\{([^}]*)\}/g;
const TYPES_BLOCK_NAME = /(?<![\w$.])([A-Za-z_]\w*)[ \t]*=/g;
const TYPES_BLOCK_MEMBER_BASE =
  /(?<![\w$.])(([A-Za-z_]\w*)[ \t]*=[ \t]*)([A-Za-z_][\w.]*)(?![\w$.])/g;
const BLOCK_KEYWORDS = 'model|type|enum|view|types|datasource|generator';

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
  for (const earlier of configs.earlier) {
    if (file === earlier || file.startsWith(`${earlier}${sep}`)) return undefined;
  }
  const namedBy = configs.named.find((entry) => entry.matches(file));
  if (namedBy !== undefined) return namedBy;
  const nearest = configs.configs
    .filter((config) => file.startsWith(`${config.dir}${sep}`))
    .sort((a, b) => b.dir.length - a.dir.length)[0];
  return nearest?.target === undefined ? undefined : nearest;
}

type Declaration = 'block' | 'alias';

/** The old names each schema declares as its own model, type or enum (`block`) or `types {}` alias (`alias`), by its config's folder. Every schema file under one config counts, so a declaration in any of them keeps the name in all. */
function declaredNames(
  schemaFiles: readonly string[],
  configs: Configs,
): ReadonlyMap<string, ReadonlyMap<string, Declaration>> {
  const declared = new Map<string, Map<string, Declaration>>();
  for (const file of schemaFiles) {
    const config = schemaConfigOf(file, configs);
    if (config?.target === undefined) continue;
    const text = readFileSync(file, 'utf8');
    if (DATASOURCE_BLOCK.test(text)) continue;
    const names = declared.get(config.dir) ?? new Map<string, Declaration>();
    for (const name of Object.keys(RENAMES[config.target])) {
      if (
        new RegExp(
          `(?:^|\\n)[ \\t]*(?:model|type|enum|view)[ \\t]+${escaped(name)}[ \\t]*\\{`,
        ).test(text)
      ) {
        names.set(name, 'block');
      }
    }
    for (const [, block = ''] of text.matchAll(TYPES_BLOCK)) {
      for (const [, alias = ''] of block.matchAll(TYPES_BLOCK_NAME)) {
        if (Object.hasOwn(RENAMES[config.target], alias) && !names.has(alias)) {
          names.set(alias, 'alias');
        }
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

function rewriteSchema(
  text: string,
  target: Target,
  declared: ReadonlyMap<string, Declaration>,
): Rewrite {
  if (DATASOURCE_BLOCK.test(text)) return { text, count: 0, left: [] };
  let count = 0;
  const left: string[] = [];
  const renames = RENAMES[target];
  let rewritten = text.replace(TYPES_BLOCK, (block: string) =>
    block.replace(
      TYPES_BLOCK_MEMBER_BASE,
      (whole: string, before: string, alias: string, base: string) => {
        const replacement = Object.hasOwn(renames, base) ? renames[base] : undefined;
        const declaration = declared.get(base);
        if (replacement === undefined || declaration === 'block') return whole;
        if (declaration === 'alias' && alias !== base) return whole;
        count += 1;
        return `${before}${replacement}`;
      },
    ),
  );
  for (const [name, replacement] of Object.entries(renames)) {
    const written = new RegExp(
      `^([ \\t]*(?!(?:${BLOCK_KEYWORDS})(?![\\w$]))[A-Za-z_]\\w*[ \\t]+(?:=[ \\t]*)?)${escaped(name)}(?![\\w$.])`,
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

/** The ranges of `text` that are comments or string and template literals, where a call is only text. */
function inertRanges(text: string): ReadonlyArray<readonly [number, number]> {
  const ranges: [number, number][] = [];
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    const start = index;
    if (char === '/' && text[index + 1] === '/') {
      const end = text.indexOf('\n', index);
      index = end === -1 ? text.length : end;
    } else if (char === '/' && text[index + 1] === '*') {
      const end = text.indexOf('*/', index + 2);
      index = end === -1 ? text.length : end + 2;
    } else if (char === "'" || char === '"' || char === '`') {
      index += 1;
      while (index < text.length && text[index] !== char) index += text[index] === '\\' ? 2 : 1;
      index += 1;
    } else {
      index += 1;
      continue;
    }
    ranges.push([start, index]);
  }
  return ranges;
}

function rewriteContract(text: string): Rewrite {
  const imported = BUILDER_IMPORT.exec(text);
  const target = targetOf(imported?.[1] ?? imported?.[2]);
  if (target === undefined || target === 'mongo') return { text, count: 0, left: [] };
  const receivers = [
    'type',
    ...[...text.matchAll(IMPORTED_TYPE_ALIAS), ...text.matchAll(DESTRUCTURED_TYPE_ALIAS)].map(
      ([, name = '']) => name,
    ),
  ];
  const receiver = [...new Set(receivers)].map(escaped).join('|');
  let count = 0;
  let rewritten = text;
  for (const [name, replacement] of Object.entries(RENAMES[target])) {
    const path = name.split('.').map(escaped).join('\\s*\\.\\s*');
    const inert = inertRanges(rewritten);
    const call = new RegExp(`(?<![\\w$])((?:${receiver})\\s*\\.\\s*)${path}(\\s*\\()`, 'g');
    rewritten = rewritten.replace(
      call,
      (whole: string, before: string, after: string, offset: number) => {
        if (inert.some(([start, end]) => offset >= start && offset < end)) return whole;
        count += 1;
        return `${before}${replacement}${after}`;
      },
    );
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
      : rewriteSchema(text, config.target, declared.get(config.dir) ?? new Map());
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
