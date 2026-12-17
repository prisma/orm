#!/usr/bin/env node
/**
 * Rewrites the type names renamed during the release candidates, which are no longer accepted, to the names that replaced them. Each new name gives the same codec, so the contract does not change.
 *
 * On PostgreSQL: `SmallInt`, `BigIntNumber`, `Numeric`, `UnboundedInt`, `Real`, `VarChar` and `VarBit` become `Int2`, `Int8Number`, `NumericString`, `NumericBigInt`, `Float4`, `Varchar` and `Varbit`. On SQLite: `BigIntNumber` becomes `IntegerNumber`. On MongoDB: `Int64` becomes `Int64BigInt`. On every SQL target: `sql.String` becomes `sql.Varchar`.
 *
 * A `.prisma` file is a schema of the target its nearest `prisma.config.*` at or above its folder imports, such as `@prisma/orm-postgres`. So is any file such a config names as its `contract`, or as the `path` of its contract entry, whatever its extension, except a TypeScript or JavaScript contract, such as `.ts`, `.mts` or `.js`. A schema with a `datasource` block, which is a Prisma 6 or Prisma 7 schema, and every file in what a config reads with `prisma6Schema(...)` or `prisma7Schema(...)`, a file or a folder, are left alone. In a schema, a field, value object member or `types {}` alias written with an old name is rewritten, keeping its arguments and attributes, whether or not the line is indented. Comments, strings and backtick literals in a schema are left as they are. A TypeScript or JavaScript file is a contract of a target when it imports that target's contract builder entry. The script reads it with the `typescript` package, of the project or of the folder the script is in, and rewrites a call of an old name only on the builder's `type` helpers: a `type` imported from the entry or read from a namespace import of it, the `type` the `defineContract` callback destructures, under any name, `.type` of the helpers object the callback takes, and a name later bound to it with `const { type } = helpers` or `const t = helpers.type`. Code in strings, comments, regular expressions and template text is not a call, so it stays.
 *
 * A schema that declares a model, type or enum with an old name, or a `types {}` alias of that name, in any schema file under its config's folder, keeps that name, because it names the declaration there. An alias of the same name whose base is the old type, such as `Real = Real`, keeps its name and gets the new base, `Real = Float4`. The script prints one line per file it changes, and one line per name it leaves for that reason.
 *
 * Usage: node rename-removed-type-names.ts [file or directory ...]
 *
 * The paths default to the working directory, which is also where the script looks for `prisma.config.*` files. In a directory it reads every file outside `node_modules`, `.git`, `dist` and `build`.
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import type * as TypeScript from 'typescript';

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
const BUILDER_MENTION = /contract-builder/;
const BUILDER_MODULE =
  /^(?:@prisma\/orm-(postgres|sqlite|mysql|mariadb|mongo)|@internal\/(postgres|sqlite|mysql|mongo))\/contract-builder$/;
const TYPES_BLOCK = /(?:^|\n)[ \t]*types[ \t]*\{([^}]*)\}/g;
const TYPES_BLOCK_MEMBER = /(?<![\w$.])([A-Za-z_]\w*)[ \t]*=/g;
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

/** `text` with the contents of its comments, strings and backtick literals replaced by spaces, so a pattern matches only schema code, and offsets and lines stay where they were. */
function schemaCode(text: string): string {
  let code = '';
  let index = 0;
  const blank = (end: number) => {
    code += text.slice(index, end).replace(/[^\n]/g, ' ');
    index = end;
  };
  while (index < text.length) {
    const char = text[index];
    if (char === '/' && text[index + 1] === '/') {
      const end = text.indexOf('\n', index);
      blank(end === -1 ? text.length : end);
    } else if (char === '"' || char === '`') {
      code += char;
      index += 1;
      let end = index;
      while (end < text.length && text[end] !== char && text[end] !== '\n') {
        end += text[end] === '\\' ? 2 : 1;
      }
      blank(Math.min(end, text.length));
    } else {
      code += char;
      index += 1;
    }
  }
  return code;
}

/** The old names each schema declares as its own model, type or enum (`block`) or `types {}` alias (`alias`), by its config's folder. Every schema file under one config counts, so a declaration in any of them keeps the name in all. */
function declaredNames(
  schemaFiles: readonly string[],
  configs: Configs,
): ReadonlyMap<string, ReadonlyMap<string, Declaration>> {
  const declared = new Map<string, Map<string, Declaration>>();
  for (const file of schemaFiles) {
    const config = schemaConfigOf(file, configs);
    if (config?.target === undefined) continue;
    const code = schemaCode(readFileSync(file, 'utf8'));
    if (DATASOURCE_BLOCK.test(code)) continue;
    const names = declared.get(config.dir) ?? new Map<string, Declaration>();
    for (const name of Object.keys(RENAMES[config.target])) {
      if (
        new RegExp(
          `(?:^|\\n)[ \\t]*(?:model|type|enum|view)[ \\t]+${escaped(name)}[ \\t]*\\{`,
        ).test(code)
      ) {
        names.set(name, 'block');
      }
    }
    for (const [, block = ''] of code.matchAll(TYPES_BLOCK)) {
      for (const [, alias = ''] of block.matchAll(TYPES_BLOCK_MEMBER)) {
        if (Object.hasOwn(RENAMES[config.target], alias) && !names.has(alias)) {
          names.set(alias, 'alias');
        }
      }
    }
    declared.set(config.dir, names);
  }
  return declared;
}

interface Edit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

interface Rewrite {
  readonly text: string;
  readonly count: number;
  readonly left: readonly string[];
}

function applied(text: string, edits: readonly Edit[]): string {
  return [...edits]
    .sort((a, b) => b.start - a.start)
    .reduce(
      (result, edit) => result.slice(0, edit.start) + edit.text + result.slice(edit.end),
      text,
    );
}

function rewriteSchema(
  text: string,
  target: Target,
  declared: ReadonlyMap<string, Declaration>,
): Rewrite {
  const code = schemaCode(text);
  if (DATASOURCE_BLOCK.test(code)) return { text, count: 0, left: [] };
  const renames = RENAMES[target];
  const edits: Edit[] = [];
  const left: string[] = [];
  for (const block of code.matchAll(TYPES_BLOCK)) {
    for (const member of block[0].matchAll(TYPES_BLOCK_MEMBER_BASE)) {
      const [, before = '', alias = '', base = ''] = member;
      const replacement = Object.hasOwn(renames, base) ? renames[base] : undefined;
      const declaration = declared.get(base);
      if (replacement === undefined || declaration === 'block') continue;
      if (declaration === 'alias' && alias !== base) continue;
      const start = block.index + member.index + before.length;
      edits.push({ start, end: start + base.length, text: replacement });
    }
  }
  for (const [name, replacement] of Object.entries(renames)) {
    const written = new RegExp(
      `^([ \\t]*(?!(?:${BLOCK_KEYWORDS})(?![\\w$]))[A-Za-z_]\\w*[ \\t]+(?:=[ \\t]*)?)${escaped(name)}(?![\\w$.])`,
      'gm',
    );
    let kept = false;
    for (const match of code.matchAll(written)) {
      const start = match.index + (match[1] ?? '').length;
      if (edits.some((edit) => edit.start === start)) continue;
      if (declared.has(name)) {
        kept = true;
        continue;
      }
      edits.push({ start, end: start + name.length, text: replacement });
    }
    if (kept) left.push(`${name} names the ${name} this schema declares, so the script leaves it`);
  }
  return { text: applied(text, edits), count: edits.length, left };
}

let typescript: typeof TypeScript | undefined;

function loadTypeScript(): typeof TypeScript {
  if (typescript !== undefined) return typescript;
  for (const from of [join(process.cwd(), 'package.json'), import.meta.url]) {
    try {
      typescript = createRequire(from)('typescript') as typeof TypeScript;
      return typescript;
    } catch {}
  }
  console.error(
    'The script reads TypeScript and JavaScript contracts with the "typescript" package, which this project does not have. Install it, for example with "pnpm add -D typescript", and run the script again.',
  );
  process.exit(1);
}

function scriptKindOf(ts: typeof TypeScript, file: string): TypeScript.ScriptKind {
  if (file.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (file.endsWith('.jsx')) return ts.ScriptKind.JSX;
  return /\.[cm]?js$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
}

/** A name that holds a contract builder's `type` helpers: `type` itself (`identifier`), or an object whose `type` property holds them (`helpers`), within `scope`. */
interface Receiver {
  readonly kind: 'identifier' | 'helpers';
  readonly name: string;
  readonly scope: TypeScript.Node;
  readonly target: Target;
}

function rewriteContract(file: string, text: string): Rewrite {
  const unchanged = { text, count: 0, left: [] };
  if (!BUILDER_MENTION.test(text)) return unchanged;
  const ts = loadTypeScript();
  const source = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    scriptKindOf(ts, file),
  );
  const defines = new Map<string, Target>();
  const namespaces = new Map<string, Target>();
  const receivers: Receiver[] = [];

  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    const entry = BUILDER_MODULE.exec(statement.moduleSpecifier.text);
    const target = targetOf(entry?.[1] ?? entry?.[2]);
    const bindings = statement.importClause?.namedBindings;
    if (target === undefined || target === 'mongo' || bindings === undefined) continue;
    if (ts.isNamespaceImport(bindings)) {
      namespaces.set(bindings.name.text, target);
      receivers.push({ kind: 'helpers', name: bindings.name.text, scope: source, target });
      continue;
    }
    for (const element of bindings.elements) {
      const imported = (element.propertyName ?? element.name).text;
      if (imported === 'defineContract') defines.set(element.name.text, target);
      if (imported === 'type') {
        receivers.push({ kind: 'identifier', name: element.name.text, scope: source, target });
      }
    }
  }
  if (defines.size === 0 && namespaces.size === 0 && receivers.length === 0) return unchanged;

  const within = (node: TypeScript.Node, scope: TypeScript.Node) =>
    node.pos >= scope.pos && node.end <= scope.end;
  const holderOf = (expression: TypeScript.Expression): Receiver | undefined =>
    ts.isIdentifier(expression)
      ? receivers.find(
          (receiver) =>
            receiver.kind === 'helpers' &&
            receiver.name === expression.text &&
            within(expression, receiver.scope),
        )
      : undefined;

  const defineTarget = (callee: TypeScript.Expression): Target | undefined => {
    if (ts.isIdentifier(callee)) return defines.get(callee.text);
    if (
      ts.isPropertyAccessExpression(callee) &&
      callee.name.text === 'defineContract' &&
      ts.isIdentifier(callee.expression)
    ) {
      return namespaces.get(callee.expression.text);
    }
    return undefined;
  };

  const collect = (node: TypeScript.Node): void => {
    if (ts.isCallExpression(node)) {
      const target = defineTarget(node.expression);
      if (target !== undefined) {
        for (const argument of node.arguments) {
          if (!ts.isArrowFunction(argument) && !ts.isFunctionExpression(argument)) continue;
          const [helpers] = argument.parameters;
          if (helpers === undefined) continue;
          if (ts.isIdentifier(helpers.name)) {
            receivers.push({ kind: 'helpers', name: helpers.name.text, scope: argument, target });
          } else if (ts.isObjectBindingPattern(helpers.name)) {
            for (const element of helpers.name.elements) {
              const key = element.propertyName ?? element.name;
              if (ts.isIdentifier(key) && key.text === 'type' && ts.isIdentifier(element.name)) {
                receivers.push({
                  kind: 'identifier',
                  name: element.name.text,
                  scope: argument,
                  target,
                });
              }
            }
          }
        }
      }
    }
    if (ts.isVariableDeclaration(node) && node.initializer !== undefined) {
      const init = node.initializer;
      if (ts.isObjectBindingPattern(node.name)) {
        const holder = holderOf(init);
        if (holder !== undefined) {
          for (const element of node.name.elements) {
            const key = element.propertyName ?? element.name;
            if (ts.isIdentifier(key) && key.text === 'type' && ts.isIdentifier(element.name)) {
              receivers.push({
                kind: 'identifier',
                name: element.name.text,
                scope: holder.scope,
                target: holder.target,
              });
            }
          }
        }
      } else if (
        ts.isIdentifier(node.name) &&
        ts.isPropertyAccessExpression(init) &&
        init.name.text === 'type'
      ) {
        const holder = holderOf(init.expression);
        if (holder !== undefined) {
          receivers.push({
            kind: 'identifier',
            name: node.name.text,
            scope: holder.scope,
            target: holder.target,
          });
        }
      }
    }
    ts.forEachChild(node, collect);
  };
  collect(source);
  const receiverTarget = (expression: TypeScript.Expression): Target | undefined => {
    for (const receiver of receivers) {
      if (!within(expression, receiver.scope)) continue;
      if (
        receiver.kind === 'identifier' &&
        ts.isIdentifier(expression) &&
        expression.text === receiver.name
      ) {
        return receiver.target;
      }
      if (
        receiver.kind === 'helpers' &&
        ts.isPropertyAccessExpression(expression) &&
        expression.name.text === 'type' &&
        ts.isIdentifier(expression.expression) &&
        expression.expression.text === receiver.name
      ) {
        return receiver.target;
      }
    }
    return undefined;
  };

  const edits: Edit[] = [];
  const visit = (node: TypeScript.Node): void => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const callee = node.expression;
      const direct = receiverTarget(callee.expression);
      const viaSql =
        callee.name.text === 'String' &&
        ts.isPropertyAccessExpression(callee.expression) &&
        callee.expression.name.text === 'sql'
          ? receiverTarget(callee.expression.expression)
          : undefined;
      const target = direct ?? viaSql;
      const name = direct !== undefined ? callee.name.text : 'sql.String';
      const replacement =
        target !== undefined && Object.hasOwn(RENAMES[target], name)
          ? RENAMES[target][name]
          : undefined;
      if (replacement !== undefined) {
        edits.push({
          start: callee.name.getStart(source),
          end: callee.name.end,
          text: replacement.split('.').at(-1) ?? replacement,
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { text: applied(text, edits), count: edits.length, left: [] };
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
      ? rewriteContract(file, text)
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
