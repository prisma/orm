#!/usr/bin/env node
/**
 * Rewrites the type names renamed during the release candidates, which are no longer accepted, to the names that replaced them. Each new name gives the same codec, so the contract does not change.
 *
 * On PostgreSQL: `SmallInt`, `BigIntNumber`, `Numeric`, `UnboundedInt`, `Real`, `VarChar` and `VarBit` become `Int2`, `Int8Number`, `NumericString`, `NumericBigInt`, `Float4`, `Varchar` and `Varbit`. On SQLite: `BigIntNumber` becomes `IntegerNumber`. On MongoDB: `Int64` becomes `Int64BigInt`. On every SQL target: `sql.String` becomes `sql.Varchar`.
 *
 * A schema is a file a `prisma.config.*` names as its `contract`, or as the `path` of its contract entry, whatever its extension, except a TypeScript or JavaScript contract, such as `.ts`, `.mts` or `.js`; so is a `.prisma` copy of it in the `migrations` folder beside that config. It is rewritten with the target the config imports, such as `@prisma/orm-postgres`. Any other `.prisma` or `.psl` file that writes an old name is reported, not rewritten, because its target is unknown. A schema with a `datasource` block, which is a Prisma 6 or Prisma 7 schema, and every file in what a config reads with `prisma6Schema(...)` or `prisma7Schema(...)`, a file or a folder, are left alone. In a schema, a field, value object member or `types {}` alias written with an old name is rewritten, keeping its arguments and attributes, whether or not the line is indented. The script reads each schema with the PSL parser of the project's `@prisma/orm-framework`, and rewrites a name only where the parser finds it as a field type or a `types {}` alias base, so comments, strings and backtick literals stay as they are. A TypeScript or JavaScript file is a contract of a target when it imports that target's contract builder entry. The script reads it with the `typescript` package, of the project or of the folder the script is in, and rewrites a call of an old name only on the builder's `type` helpers: a `type` imported from the entry or read from a namespace import of it, the `type` the `defineContract` callback destructures, under any name, `.type` of the helpers object the callback takes, and a name later bound to it with `const { type } = helpers` or `const t = helpers.type`. It follows bindings, not names, so a parameter or variable of the same name that shadows one of these is left alone, and it follows none that anything assigns to. Only files that start with `// use prisma-8`, as a Prisma 8 schema's files must, count as schemas. Code in strings, comments, regular expressions and template text is not a call, so it stays.
 *
 * A schema that declares a model, type or enum with an old name, or a `types {}` alias of that name, in any schema file under its config's folder, keeps that name, because it names the declaration there. An alias of the same name whose base is the old type, such as `Real = Real`, keeps its name and gets the new base, `Real = Float4`. The script prints one line per file it changes, and one line per name it leaves for that reason.
 *
 * Usage: node rename-removed-type-names.ts [file or directory ...]
 *
 * The paths default to the working directory, which is also where the script looks for `prisma.config.*` files. In a directory it reads every file outside `node_modules`, `.git`, `dist` and `build`.
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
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

const OLD_NAMES = new Set(Object.values(RENAMES).flatMap((renames) => Object.keys(renames)));

const SKIPPED_DIRECTORIES = new Set(['node_modules', '.git', 'dist', 'build']);
const CONFIG_FILE = /^prisma\.config\.(?:[cm]?ts|[cm]?js)$/;
const SOURCE_FILE = /\.(?:[cm]?ts|tsx|[cm]?js|jsx)$/;
const TARGET_ENTRY = /['"]@prisma\/orm-(postgres|sqlite|mysql|mariadb|mongo)(?:\/[\w/-]*)?['"]/;
const CONTRACT_PATH = /\bcontract\s*:\s*(?:\{[^}]*?\bpath\s*:\s*)?['"]([^'"]+)['"]/g;
const EARLIER_SCHEMA_PATH = /\bprisma[67]Schema\s*\(\s*['"]([^'"]+)['"]/g;
const BUILDER_MENTION = /contract-builder/;
const PRISMA_8_DIRECTIVE = /^(\s*\/\/ *use +)(prisma-8|prisma-next)( *)(?!\S)/;
const BUILDER_MODULE =
  /^(?:@prisma\/orm-(postgres|sqlite|mysql|mariadb|mongo)|@internal\/(postgres|sqlite|mysql|mongo))\/contract-builder$/;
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

/** A `contract` path of a config: whether it names a file, and the files it names, which may be outside the config's folder. */
interface ContractPath extends Config {
  readonly matches: (file: string) => boolean;
  readonly files: () => readonly string[];
}

interface Configs {
  readonly configs: readonly Config[];
  readonly named: readonly ContractPath[];
  readonly earlier: ReadonlySet<string>;
}

/** The files a resolved `contract` path names: the path itself when it has no glob, otherwise every file under the folder its glob starts in that the glob matches. */
function contractFiles(path: string, matches: (file: string) => boolean): () => readonly string[] {
  if (!/[*?{]/.test(path)) return () => (existsSync(path) ? [path] : []);
  const segments = path.split(sep);
  const globAt = segments.findIndex((segment) => /[*?{]/.test(segment));
  const base = segments.slice(0, globAt).join(sep) || sep;
  return () => (existsSync(base) ? everyFileUnder(base).filter(matches) : []);
}

function readConfigs(root: string): Configs {
  const configs: Config[] = [];
  const named: ContractPath[] = [];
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
      const resolved = resolve(dir, path);
      const matches = pathMatcher(resolved);
      named.push({ matches, files: contractFiles(resolved, matches), dir, target });
    }
    for (const [, path = ''] of text.matchAll(EARLIER_SCHEMA_PATH)) earlier.add(resolve(dir, path));
  }
  return { configs, named, earlier };
}

/** Whether a config reads `file` as a Prisma 6 or Prisma 7 schema, itself or in a folder it names. */
function isEarlierSchema(file: string, configs: Configs): boolean {
  return [...configs.earlier].some(
    (earlier) => file === earlier || file.startsWith(`${earlier}${sep}`),
  );
}

const optedIn = new Map<string, boolean>();
/** Whether `file` opts in to Prisma 8 with a `// use prisma-8` line, as every file of a Prisma 8 schema must. */
function isOptedIn(file: string): boolean {
  let known = optedIn.get(file);
  if (known === undefined) {
    known = PRISMA_8_DIRECTIVE.test(readFileSync(file, 'utf8'));
    optedIn.set(file, known);
  }
  return known;
}

/** The config whose schema `file` is: one the config's contract reads, or a copy of it in the config's migrations folder, opted in to Prisma 8. `undefined` for every other file, whose target the script cannot know. */
function schemaConfigOf(file: string, configs: Configs): Config | undefined {
  if (isEarlierSchema(file, configs) || !isOptedIn(file)) return undefined;
  const namedBy = configs.named.find((entry) => entry.matches(file));
  if (namedBy !== undefined) return namedBy;
  const nearest = configs.configs
    .filter((config) => file.startsWith(`${config.dir}${sep}`))
    .sort((a, b) => b.dir.length - a.dir.length)[0];
  if (nearest?.target === undefined || !file.endsWith('.prisma')) return undefined;
  return file.startsWith(`${join(nearest.dir, 'migrations')}${sep}`) ? nearest : undefined;
}

type PslSyntax = typeof import('@prisma/orm-framework/psl-parser/syntax');
type PslBinding = typeof import('@prisma/orm-framework/psl-parser');

/** The PSL parser and binder of the project's `@prisma/orm-framework`. */
interface Psl {
  readonly syntax: PslSyntax;
  readonly binding: PslBinding;
}

let loadedPsl: Psl | undefined;

function hasFunction(value: unknown, key: string): boolean {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    typeof Reflect.get(value, key) === 'function'
  );
}

/** Whether a loaded `psl-parser/syntax` module has what this script calls. */
function isPslSyntax(value: unknown): value is PslSyntax {
  return (
    typeof value === 'object' &&
    value !== null &&
    hasFunction(value, 'parse') &&
    ['GenericBlockDeclarationAst', 'TypeAnnotationAst'].every((name) =>
      hasFunction(Reflect.get(value, name), 'cast'),
    )
  );
}

/** Whether a loaded `psl-parser` module has what this script calls. */
function isPslBinding(value: unknown): value is PslBinding {
  return (
    typeof value === 'object' &&
    value !== null &&
    hasFunction(value, 'buildSymbolTable') &&
    hasFunction(value, 'createBinder') &&
    typeof Reflect.get(value, 'EMPTY_DATA_TYPES') === 'object'
  );
}

/** The version in the `package.json` of the package the file at `path` belongs to. */
function installedVersion(path: string): string {
  for (let dir = dirname(path); dir !== dirname(dir); dir = dirname(dir)) {
    try {
      const manifest: unknown = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
      const version =
        typeof manifest === 'object' && manifest !== null
          ? Reflect.get(manifest, 'version')
          : undefined;
      if (typeof version === 'string') return version;
    } catch {}
  }
  return 'of unknown version';
}

async function loadPsl(): Promise<Psl> {
  if (loadedPsl !== undefined) return loadedPsl;
  for (const from of [join(process.cwd(), 'package.json'), import.meta.url]) {
    const require = createRequire(from);
    let syntaxPath: string;
    try {
      syntaxPath = require.resolve('@prisma/orm-framework/psl-parser/syntax');
    } catch {
      continue;
    }
    let binding: unknown;
    try {
      binding = await import(
        pathToFileURL(require.resolve('@prisma/orm-framework/psl-parser')).href
      );
    } catch {
      binding = undefined;
    }
    const syntax: unknown = await import(pathToFileURL(syntaxPath).href);
    if (!isPslSyntax(syntax) || !isPslBinding(binding)) {
      console.error(
        `The PSL parser of the installed "@prisma/orm-framework" ${installedVersion(syntaxPath)} does not have the functions this script reads schemas with. Upgrade the project's Prisma 8 packages to the release these instructions are for, and run the script again. No file was changed.`,
      );
      process.exit(1);
    }
    loadedPsl = { syntax, binding };
    return loadedPsl;
  }
  console.error(
    'The script reads schemas with the PSL parser of "@prisma/orm-framework", which this project does not have. Run the script from the root of the Prisma 8 project, after installing its dependencies.',
  );
  process.exit(1);
}

/** The types the binder resolves names against: each removed name of `target` and its replacement. A name a schema declares hides them, as it hides the target's own types, so a reference that resolves to one of them is the built-in type. */
function contributedTypes(target: Target): Record<string, unknown> {
  const placeholder = () => ({
    kind: 'typeConstructor',
    output: { codecId: 'removed-renamed-type-names/placeholder@1' },
  });
  const types: Record<string, unknown> = {};
  const namespaces = new Map<string, Record<string, unknown>>();
  for (const [old, replacement] of Object.entries(RENAMES[target])) {
    for (const name of [old, replacement]) {
      const [first = '', member] = name.split('.');
      if (member === undefined) {
        types[first] = placeholder();
        continue;
      }
      const namespace = namespaces.get(first) ?? {};
      namespace[member] = placeholder();
      namespaces.set(first, namespace);
      types[first] = namespace;
    }
  }
  return types;
}

/** A type written in a schema: its name as written, where it is, and what the binder resolves it to. */
interface TypeReference {
  readonly path: string;
  /** Where its last name is, such as `String` of `sql.String`: the only part a rewrite changes, so spaces and comments inside the name stay. */
  readonly start: number;
  readonly end: number;
  /** The built-in type it names, such as `Real` or `sql.String`, when it names one. */
  readonly builtIn: string | undefined;
  /** Whether it names a declaration of the schema: a model, composite type, enum or `types {}` alias. */
  readonly declared: boolean;
}

interface BoundSchemaFile {
  readonly hasDatasource: boolean;
  readonly references: readonly TypeReference[];
}

interface SchemaInput {
  readonly file: string;
  readonly text: string;
}

/** Parses and binds the files of one schema together, as the contract source does, and returns each file's type references. */
function bindSchema(
  psl: Psl,
  target: Target,
  inputs: readonly SchemaInput[],
): ReadonlyMap<string, BoundSchemaFile> {
  const parsed = inputs.map(({ file, text }) => ({ file, result: psl.syntax.parse(text, file) }));
  const [first, ...rest] = parsed.map(({ result }) => result.sources);
  const bound = new Map<string, BoundSchemaFile>();
  if (first === undefined) return bound;
  const sources = first.merge(...rest);
  const { symbolTable } = psl.binding.buildSymbolTable({
    documents: parsed.map(({ result }) => result.document),
    sources,
    defaultNamespaceId: 'public',
  });
  const { binder } = psl.binding.createBinder({
    capabilityMixins: [],
    symbolTable,
    sources,
    context: {
      authoringContributions: {
        type: contributedTypes(target),
        entityTypes: {},
        pslBlockDescriptors: {},
        modelAttributes: {},
        attributeSpecs: { model: {}, field: {}, block: {} },
      },
      dataTypes: psl.binding.EMPTY_DATA_TYPES,
      generatorFunctions: {},
      controlMutationDefaults: { defaultFunctionRegistry: new Map() },
    },
  });
  for (const { file, result } of parsed) {
    let hasDatasource = false;
    const references: TypeReference[] = [];
    for (const element of result.document.syntax.descendants()) {
      if (!('descendants' in element)) continue;
      if (psl.syntax.GenericBlockDeclarationAst.cast(element)?.keyword()?.text === 'datasource') {
        hasDatasource = true;
      }
      const name = psl.syntax.TypeAnnotationAst.cast(element)?.name();
      if (name === undefined) continue;
      const lastToken = [...name.segments()].at(-1)?.token();
      if (lastToken === undefined) continue;
      const resolution = binder.symbolForNode(name.syntax);
      const builtIn =
        resolution?.kind === 'contributedType' ? resolution.symbol.path.join('.') : undefined;
      references.push({
        path: name.path().join('.'),
        start: lastToken.offset,
        end: lastToken.offset + lastToken.textLength,
        builtIn,
        declared:
          resolution !== undefined &&
          resolution.kind !== 'contributedType' &&
          resolution.kind !== 'contributedNamespace',
      });
    }
    bound.set(file, { hasDatasource, references });
  }
  return bound;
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

function lineAt(text: string, offset: number): number {
  return text.slice(0, offset).split('\n').length;
}

/** Rewrites the removed names `edited` files of one schema write where each names the built-in type, and only where its replacement, bound in the same place, names the built-in replacement too. */
function rewriteSchema(
  psl: Psl,
  target: Target,
  schema: readonly SchemaInput[],
  edited: ReadonlySet<string>,
): ReadonlyMap<string, Rewrite> {
  const renames = RENAMES[target];
  const bound = bindSchema(psl, target, schema);
  const candidates = new Map<string, (Edit & { readonly from: string; readonly to: string })[]>();
  const kept = new Map<string, Set<string>>();
  for (const { file } of schema) {
    const references = bound.get(file);
    if (!edited.has(file) || references === undefined || references.hasDatasource) continue;
    for (const reference of references.references) {
      const replacement = Object.hasOwn(renames, reference.path)
        ? renames[reference.path]
        : undefined;
      if (replacement === undefined) continue;
      if (reference.builtIn === reference.path) {
        const edits = candidates.get(file) ?? [];
        edits.push({
          start: reference.start,
          end: reference.end,
          text: replacement.split('.').at(-1) ?? replacement,
          from: reference.path,
          to: replacement,
        });
        candidates.set(file, edits);
      } else if (reference.declared) {
        const names = kept.get(file) ?? new Set<string>();
        names.add(reference.path);
        kept.set(file, names);
      }
    }
  }
  const proposed = schema.map(({ file, text }) => ({
    file,
    text: applied(text, candidates.get(file) ?? []),
  }));
  const rebound = bindSchema(psl, target, proposed);
  const results = new Map<string, Rewrite>();
  for (const { file, text } of schema) {
    if (!edited.has(file)) continue;
    const edits = [...(candidates.get(file) ?? [])].sort((a, b) => a.start - b.start);
    const references = rebound.get(file)?.references ?? [];
    const verified: Edit[] = [];
    const left = [...(kept.get(file) ?? [])].map(
      (name) => `${name} names the ${name} this schema declares, so the script leaves it`,
    );
    let shift = 0;
    for (const edit of edits) {
      const start = edit.start + shift;
      shift += edit.text.length - (edit.end - edit.start);
      const after = references.find((reference) => reference.start === start);
      if (after?.builtIn === edit.to) verified.push(edit);
      else {
        left.push(
          `line ${lineAt(text, edit.start)}: ${edit.from} stays, because ${edit.to} names another declaration of this schema there; rewrite it by hand`,
        );
      }
    }
    results.set(file, { text: applied(text, verified), count: verified.length, left });
  }
  return results;
}

/** The old names a schema file no config reads writes as types, which the script reports and leaves. */
function oldNamesIn(psl: Psl, file: string, text: string): readonly string[] {
  const { document } = psl.syntax.parse(text, file);
  const names = new Set<string>();
  for (const element of document.syntax.descendants()) {
    if (!('descendants' in element)) continue;
    if (psl.syntax.GenericBlockDeclarationAst.cast(element)?.keyword()?.text === 'datasource') {
      return [];
    }
    const path = psl.syntax.TypeAnnotationAst.cast(element)?.name()?.path().join('.');
    if (path !== undefined && OLD_NAMES.has(path)) names.add(path);
  }
  return [...names];
}

let typescript: typeof TypeScript | undefined;

function loadTypeScript(): typeof TypeScript {
  if (typescript !== undefined) return typescript;
  for (const from of [join(process.cwd(), 'package.json'), import.meta.url]) {
    try {
      const loaded: typeof TypeScript = createRequire(from)('typescript');
      typescript = loaded;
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

/** A binding that holds a contract builder's `type` helpers: `type` itself (`identifier`), or an object whose `type` property holds them (`helpers`). */
interface Receiver {
  readonly kind: 'identifier' | 'helpers';
  readonly symbol: TypeScript.Symbol;
  readonly target: Target;
  /** The `defineContract` function it belongs to, or the file for a binding imported from the builder entry. */
  readonly callback: TypeScript.Node;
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
  const options = { allowJs: true, noLib: true, noResolve: true, types: [] };
  const host = ts.createCompilerHost(options);
  host.getSourceFile = (name) => (name === file ? source : undefined);
  host.fileExists = (name) => name === file;
  host.readFile = (name) => (name === file ? text : undefined);
  const checker = ts.createProgram([file], options, host).getTypeChecker();
  const symbolOf = (node: TypeScript.Node) => checker.getSymbolAtLocation(node);

  const defines = new Map<TypeScript.Symbol, Target>();
  const namespaces = new Map<TypeScript.Symbol, Target>();
  const receivers: Receiver[] = [];
  /** Every binding something assigns to: by `=` and the compound assignments, by `++` and `--`, and as a target of a destructuring assignment or of a `for` loop that declares nothing. */
  const assigned = new Set<TypeScript.Symbol>();
  /** Every binding a member of which something writes: `helpers.type = …`, `type['Real'] = …`, `delete type.Real`, `Object.assign(type, …)`. */
  const memberWritten = new Set<TypeScript.Symbol>();
  const markMemberOf = (expression: TypeScript.Expression): void => {
    let root = expression;
    while (ts.isPropertyAccessExpression(root) || ts.isElementAccessExpression(root)) {
      root = root.expression;
    }
    const symbol = ts.isIdentifier(root) ? symbolOf(root) : undefined;
    if (symbol !== undefined) memberWritten.add(symbol);
  };
  const markTargets = (target: TypeScript.Node): void => {
    if (ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target)) {
      markMemberOf(target);
    } else if (ts.isIdentifier(target)) {
      const symbol = symbolOf(target);
      if (symbol !== undefined) assigned.add(symbol);
    } else if (ts.isShorthandPropertyAssignment(target)) {
      const symbol = checker.getShorthandAssignmentValueSymbol(target);
      if (symbol !== undefined) assigned.add(symbol);
    } else if (ts.isPropertyAssignment(target)) {
      markTargets(target.initializer);
    } else if (
      ts.isObjectLiteralExpression(target) ||
      ts.isArrayLiteralExpression(target) ||
      ts.isParenthesizedExpression(target) ||
      ts.isSpreadElement(target) ||
      ts.isSpreadAssignment(target) ||
      (ts.isBinaryExpression(target) && target.operatorToken.kind === ts.SyntaxKind.EqualsToken)
    ) {
      const parts = ts.isBinaryExpression(target) ? [target.left] : target.getChildren(source);
      for (const part of parts) markTargets(part);
    } else if (ts.isSyntaxList(target)) {
      for (const part of target.getChildren(source)) markTargets(part);
    }
  };
  const findAssignments = (node: TypeScript.Node): void => {
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
    ) {
      markTargets(node.left);
    } else if (
      (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
      (node.operator === ts.SyntaxKind.PlusPlusToken ||
        node.operator === ts.SyntaxKind.MinusMinusToken)
    ) {
      markTargets(node.operand);
    } else if (
      (ts.isForOfStatement(node) || ts.isForInStatement(node)) &&
      !ts.isVariableDeclarationList(node.initializer)
    ) {
      markTargets(node.initializer);
    } else if (ts.isDeleteExpression(node)) {
      markMemberOf(node.expression);
    } else if (
      ts.isCallExpression(node) &&
      (ts.isPropertyAccessExpression(node.expression) ||
        ts.isElementAccessExpression(node.expression)) &&
      ts.isIdentifier(node.expression.expression) &&
      (node.expression.expression.text === 'Object' ||
        node.expression.expression.text === 'Reflect') &&
      node.arguments[0] !== undefined
    ) {
      markMemberOf(node.arguments[0]);
    }
    ts.forEachChild(node, findAssignments);
  };
  findAssignments(source);

  /** Records `name` as a holder of the builder's `type` helpers, unless something assigns to it, when what it holds at a call is not known. */
  const add = (
    kind: Receiver['kind'],
    name: TypeScript.Node,
    target: Target,
    callback: TypeScript.Node,
  ) => {
    const symbol = symbolOf(name);
    if (symbol !== undefined && !assigned.has(symbol)) {
      receivers.push({ kind, symbol, target, callback });
    }
  };

  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    const entry = BUILDER_MODULE.exec(statement.moduleSpecifier.text);
    const target = targetOf(entry?.[1] ?? entry?.[2]);
    const bindings = statement.importClause?.namedBindings;
    if (target === undefined || target === 'mongo' || bindings === undefined) continue;
    if (ts.isNamespaceImport(bindings)) {
      const symbol = symbolOf(bindings.name);
      if (symbol !== undefined) namespaces.set(symbol, target);
      add('helpers', bindings.name, target, source);
      continue;
    }
    for (const element of bindings.elements) {
      const imported = (element.propertyName ?? element.name).text;
      const symbol = symbolOf(element.name);
      if (imported === 'defineContract' && symbol !== undefined) defines.set(symbol, target);
      if (imported === 'type') add('identifier', element.name, target, source);
    }
  }
  if (defines.size === 0 && namespaces.size === 0 && receivers.length === 0) return unchanged;

  const find = (kind: Receiver['kind'], node: TypeScript.Node): Receiver | undefined => {
    const symbol = symbolOf(node);
    return symbol === undefined
      ? undefined
      : receivers.find((receiver) => receiver.kind === kind && receiver.symbol === symbol);
  };

  /** A property read, `object.name` or `object['name']`, with where its name is written. */
  const memberOf = (
    expression: TypeScript.Expression,
  ):
    | {
        readonly object: TypeScript.Expression;
        readonly name: string;
        readonly start: number;
        readonly end: number;
      }
    | undefined => {
    if (ts.isPropertyAccessExpression(expression)) {
      return {
        object: expression.expression,
        name: expression.name.text,
        start: expression.name.getStart(source),
        end: expression.name.end,
      };
    }
    if (
      ts.isElementAccessExpression(expression) &&
      (ts.isStringLiteral(expression.argumentExpression) ||
        ts.isNoSubstitutionTemplateLiteral(expression.argumentExpression))
    ) {
      const key = expression.argumentExpression;
      return {
        object: expression.expression,
        name: key.text,
        start: key.getStart(source) + 1,
        end: key.end - 1,
      };
    }
    return undefined;
  };

  const defineTarget = (callee: TypeScript.Expression): Target | undefined => {
    if (ts.isIdentifier(callee)) {
      const symbol = symbolOf(callee);
      return symbol === undefined ? undefined : defines.get(symbol);
    }
    if (
      ts.isPropertyAccessExpression(callee) &&
      callee.name.text === 'defineContract' &&
      ts.isIdentifier(callee.expression)
    ) {
      const symbol = symbolOf(callee.expression);
      return symbol === undefined ? undefined : namespaces.get(symbol);
    }
    return undefined;
  };

  const addTypeBindings = (
    pattern: TypeScript.ObjectBindingPattern,
    target: Target,
    callback: TypeScript.Node,
  ) => {
    for (const element of pattern.elements) {
      const key = element.propertyName ?? element.name;
      if (ts.isIdentifier(key) && key.text === 'type' && ts.isIdentifier(element.name)) {
        add('identifier', element.name, target, callback);
      }
    }
  };

  /** The function a `defineContract` argument is: written in place, or named and declared in this file as a function or a variable that holds one and that nothing assigns to. */
  const factoryOf = (
    argument: TypeScript.Expression,
  ): TypeScript.SignatureDeclarationBase | undefined => {
    if (ts.isArrowFunction(argument) || ts.isFunctionExpression(argument)) return argument;
    if (!ts.isIdentifier(argument)) return undefined;
    const symbol = symbolOf(argument);
    const [declaration] = symbol?.declarations ?? [];
    if (symbol === undefined || assigned.has(symbol)) return undefined;
    if (declaration === undefined || declaration.getSourceFile() !== source) return undefined;
    if (ts.isFunctionDeclaration(declaration)) return declaration;
    if (
      ts.isVariableDeclaration(declaration) &&
      declaration.initializer !== undefined &&
      (ts.isArrowFunction(declaration.initializer) ||
        ts.isFunctionExpression(declaration.initializer))
    ) {
      return declaration.initializer;
    }
    return undefined;
  };

  const collectFactories = (node: TypeScript.Node): void => {
    if (ts.isCallExpression(node)) {
      const target = defineTarget(node.expression);
      if (target !== undefined) {
        for (const argument of node.arguments) {
          const factory = factoryOf(argument);
          const [helpers] = factory?.parameters ?? [];
          if (factory === undefined || helpers === undefined) continue;
          if (ts.isIdentifier(helpers.name)) add('helpers', helpers.name, target, factory);
          else if (ts.isObjectBindingPattern(helpers.name)) {
            addTypeBindings(helpers.name, target, factory);
          }
        }
      }
    }
    ts.forEachChild(node, collectFactories);
  };
  collectFactories(source);

  const collect = (node: TypeScript.Node): void => {
    if (ts.isVariableDeclaration(node) && node.initializer !== undefined) {
      const init = node.initializer;
      if (ts.isObjectBindingPattern(node.name) && ts.isIdentifier(init)) {
        const holder = find('helpers', init);
        if (holder !== undefined) addTypeBindings(node.name, holder.target, holder.callback);
      } else if (ts.isIdentifier(node.name)) {
        const member = memberOf(init);
        if (member?.name === 'type' && ts.isIdentifier(member.object)) {
          const holder = find('helpers', member.object);
          if (holder !== undefined) add('identifier', node.name, holder.target, holder.callback);
        }
      }
    }
    ts.forEachChild(node, collect);
  };
  collect(source);

  /** Every `defineContract` function, or the file, in which something writes a member of the helpers, of their `type`, or of a binding read from either: one write there leaves every call in it. */
  const blocked = new Set(
    receivers
      .filter((receiver) => memberWritten.has(receiver.symbol))
      .map(({ callback }) => callback),
  );
  const isWritten = (receiver: Receiver) => blocked.has(receiver.callback);
  const receiverOf = (expression: TypeScript.Expression): Receiver | undefined => {
    if (ts.isIdentifier(expression)) return find('identifier', expression);
    const member = memberOf(expression);
    if (member?.name === 'type' && ts.isIdentifier(member.object)) {
      return find('helpers', member.object);
    }
    return undefined;
  };

  const edits: Edit[] = [];
  const left: string[] = [];
  const visit = (node: TypeScript.Node): void => {
    const callee = ts.isCallExpression(node) ? memberOf(node.expression) : undefined;
    if (callee !== undefined) {
      const direct = receiverOf(callee.object);
      const sql = callee.name === 'String' ? memberOf(callee.object) : undefined;
      const viaSql = sql?.name === 'sql' ? receiverOf(sql.object) : undefined;
      const receiver = direct ?? viaSql;
      const name = direct !== undefined ? callee.name : 'sql.String';
      const replacement =
        receiver !== undefined && Object.hasOwn(RENAMES[receiver.target], name)
          ? RENAMES[receiver.target][name]
          : undefined;
      if (replacement !== undefined && receiver !== undefined && isWritten(receiver)) {
        const { line } = source.getLineAndCharacterOfPosition(callee.start);
        left.push(
          `line ${line + 1}: the call of ${name} stays, because the contract it is in writes to its type helpers; rewrite it by hand`,
        );
      } else if (replacement !== undefined) {
        edits.push({
          start: callee.start,
          end: callee.end,
          text: replacement.split('.').at(-1) ?? replacement,
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { text: applied(text, edits), count: edits.length, left };
}

const root = process.cwd();
const configs = readConfigs(root);
const isSchemaFile = (file: string) =>
  file.endsWith('.prisma') || configs.named.some((entry) => entry.matches(file));
const paths = process.argv.slice(2);
const given = [
  ...new Set(
    (paths.length === 0 ? [root] : paths.map((path) => resolve(root, path))).flatMap(filesUnder),
  ),
].sort();
const selected = given.filter((file) =>
  isSchemaFile(file) ? schemaConfigOf(file, configs)?.target !== undefined : SOURCE_FILE.test(file),
);
const unread = given.filter(
  (file) =>
    /\.(?:prisma|psl)$/.test(file) &&
    schemaConfigOf(file, configs) === undefined &&
    !isEarlierSchema(file, configs),
);

const psl = selected.some(isSchemaFile) || unread.length > 0 ? await loadPsl() : undefined;

/** Every file under `dir` but those in `node_modules` and `.git`, as a contract glob can match a file in a `build` or `dist` folder. */
function everyFileUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === 'node_modules' || entry.name === '.git' ? [] : everyFileUnder(path);
    }
    return entry.isFile() ? [path] : [];
  });
}

/** The files of the schema `file` is part of: every opted-in file its config's contract reads, when it is one of them, otherwise `file` alone, such as a copy in a migrations folder. */
function schemaFilesOf(file: string, config: Config): readonly string[] {
  const entries = configs.named.filter((entry) => entry.dir === config.dir);
  if (!entries.some((entry) => entry.matches(file))) return [file];
  return [...new Set(entries.flatMap((entry) => entry.files()))].sort().filter(isOptedIn);
}

const schemaResults = new Map<string, Rewrite>();
if (psl !== undefined) {
  const schemas = new Map<
    string,
    { target: Target; files: readonly string[]; edited: Set<string> }
  >();
  for (const file of selected) {
    const config = isSchemaFile(file) ? schemaConfigOf(file, configs) : undefined;
    if (config?.target === undefined) continue;
    const files = schemaFilesOf(file, config);
    const key = files.length === 1 ? file : `config:${config.dir}`;
    const schema = schemas.get(key) ?? { target: config.target, files, edited: new Set<string>() };
    schema.edited.add(file);
    schemas.set(key, schema);
  }
  for (const { target, files, edited } of schemas.values()) {
    const inputs = files.map((file) => ({ file, text: readFileSync(file, 'utf8') }));
    for (const [file, result] of rewriteSchema(psl, target, inputs, edited)) {
      schemaResults.set(file, result);
    }
  }
}

const results = selected.map((file) => {
  const isSchema = isSchemaFile(file);
  const result = isSchema
    ? (schemaResults.get(file) ?? { text: '', count: 0, left: [] })
    : rewriteContract(file, readFileSync(file, 'utf8'));
  return { file, isSchema, result };
});

for (const file of unread) {
  if (psl === undefined) break;
  const names = oldNamesIn(psl, file, readFileSync(file, 'utf8'));
  if (names.length === 0) continue;
  results.push({
    file,
    isSchema: true,
    result: {
      text: '',
      count: 0,
      left: [
        `no config reads this file as a Prisma 8 schema, so its target is unknown and the script leaves ${names.join(', ')}; rewrite each by hand by the table if it is a Prisma 8 type name`,
      ],
    },
  });
}
results.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));

let changed = 0;
for (const { file, isSchema, result } of results) {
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
