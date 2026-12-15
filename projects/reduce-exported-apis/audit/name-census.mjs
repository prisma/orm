// Lists who imports each exported name of each published path of the four GA platform packages.
// Run from the repository root: node projects/reduce-exported-apis/audit/name-census.mjs [--package @prisma/orm-framework]
// Reads each package's committed api.txt for the names, this repository's tracked files, and the outside products and the documentation site (prisma/web) from shallow clones under wip/repos/. Writes wip/ga5/name-census-<package>.json.
//
// It also reads each GA package's built declaration files (`dist/*.d.mts`) to learn which path another package's declarations import a type from, so run `pnpm build` first. The shell build remains the final check that no published declaration names an unpublished path.
//
// An import is followed through re-exports to the module that declares the name: a facade's forwarded path, a facade module's `export … from`, and a package-level path the build makes from its subpaths. An import by workspace name (`@internal/contract/types`) counts for the path the build publishes it as.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { packageLevels } from '../../../packages/0-shared/publish-surface/src/levels.ts';
import { publicShells } from '../../../packages/0-shared/publish-surface/src/shells.ts';
import { APPLICATION_SCOPES, isChangeRecord } from './documents.mjs';

const root = process.cwd();
const ts = createRequire(join(root, 'package.json'))('typescript');
const publicDir = 'packages/9-public/@prisma';
const outsideRepos = ['composer', 'prisma-cli', 'pdp-control-plane', 'create-prisma', 'web'];
export const targetShells = [
  '@prisma/orm-framework',
  '@prisma/orm-family-sql',
  '@prisma/orm-target-postgres',
  '@prisma/orm-toolchain',
];
const ALL = '*';
const identifier = /[A-Za-z_$][\w$]*/g;

// ---------------------------------------------------------------- api.txt

const declarationHead =
  /^(?:export type )?(?:declare )?(?:abstract )?(?:class|interface|type|const|let|var|function|enum|namespace) ([A-Za-z_$][\w$]*)/;
const reexportLine = /^export (?:type )?([A-Za-z_$][\w$]*)(?: = ([A-Za-z_$][\w$]*))? from (\S+)$/;
const everythingLine = /^everything from ([^,\s]+)/;

const args = process.argv.slice(2);
const target = args.includes('--package')
  ? args[args.indexOf('--package') + 1]
  : '@prisma/orm-framework';
/**
 * The main commit each package's slice started from, or last merged. A target package's names are those its api.txt listed there or lists now, so a name the slice stops publishing keeps its row; `published` says whether api.txt still lists it.
 */
const baselines = {
  '@prisma/orm-framework': 'b157b8791eaa4e47522a6b47451fbdd5284cfe61',
  '@prisma/orm-family-sql': '7d974720e5200c64aef2bdb935e2f1592d81b6f4',
  '@prisma/orm-target-postgres': '1d7f3d21620e5bf8e1a003921782ba5d028b1f8e',
  '@prisma/orm-toolchain': 'af6a0ff51b2d610a4996407e452fd2db174117fd',
};
const baseline = baselines[target];
if (baseline === undefined) {
  console.error(
    `No baseline for ${target}: add the commit its slice started from to \`baselines\`.`,
  );
  process.exit(1);
}

const apiFileOf = (shell) => `${publicDir}/${shell.replace('@prisma/', '')}/api.txt`;

/** A package's api.txt: per path, its declared names with their lines, its named re-exports and its `everything from` sources. Reading a second text into the same result adds the names it lacks. */
function readApi(shell, content, published, result = { paths: new Map(), notExported: new Map() }) {
  const file = apiFileOf(shell);
  const { paths, notExported } = result;
  for (const line of content.split('\n')) {
    if (line === '' || line.startsWith('#')) continue;
    if (line.startsWith('(not exported) ')) {
      const text = line.slice('(not exported) '.length).replace(/^deprecated: /, '');
      const name = declarationHead.exec(text)?.[1];
      if (name === undefined || (!published && notExported.has(name))) continue;
      notExported.set(name, [...(notExported.get(name) ?? []), text]);
      continue;
    }
    const colon = line.indexOf(': ');
    const subpath = line.slice(0, colon);
    let text = line.slice(colon + 2).replace(/^deprecated: /, '');
    // A module augmentation adds to another path's declaration; it is not a name of this path.
    if (text.startsWith('augments ')) continue;
    const isDefault = text.startsWith('export default = ');
    if (isDefault) text = text.slice('export default = '.length);
    const path = subpath === '.' ? shell : `${shell}/${subpath.slice(2)}`;
    let entry = paths.get(path);
    if (entry === undefined) {
      entry = { names: new Map(), everything: [] };
      paths.set(path, entry);
    }
    const everything = everythingLine.exec(text);
    if (everything) {
      if (!entry.everything.includes(everything[1])) entry.everything.push(everything[1]);
      continue;
    }
    const reexport = reexportLine.exec(text);
    if (reexport) {
      if (!published && entry.names.has(reexport[1])) continue;
      entry.names.set(reexport[1], {
        lines: [text],
        reexport: { from: reexport[3], name: reexport[2] ?? reexport[1] },
        published,
      });
      continue;
    }
    const declared = declarationHead.exec(text)?.[1];
    if (declared === undefined) {
      console.error(`${file}: cannot read the name of: ${line}`);
      process.exit(1);
    }
    const name = isDefault ? 'default' : declared;
    const named = entry.names.get(name) ?? { lines: [], published };
    if (named.published !== published) continue;
    named.lines.push(text);
    entry.names.set(name, named);
  }
  return result;
}

const gitShow = (ref, file) => {
  try {
    return execFileSync('git', ['show', `${ref}:${file}`], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 1 << 28,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return '';
  }
};

const apis = new Map();
for (const dir of readdirSync(join(root, publicDir))) {
  const manifest = join(root, publicDir, dir, 'package.json');
  if (!existsSync(manifest)) continue;
  const name = JSON.parse(readFileSync(manifest, 'utf8')).name;
  const current = existsSync(join(root, apiFileOf(name)))
    ? readFileSync(join(root, apiFileOf(name)), 'utf8')
    : '';
  const api = readApi(name, current, true);
  if (targetShells.includes(name)) readApi(name, gitShow(baseline, apiFileOf(name)), false, api);
  apis.set(name, api);
}
const shellNames = [...apis.keys()].sort((a, b) => b.length - a.length);
const shellOfSpecifier = (specifier) =>
  shellNames.find((shell) => specifier === shell || specifier.startsWith(`${shell}/`));

// ---------------------------------------------------------------- shells

/** Workspace package name -> its shell, entry and directory. */
const workspaces = new Map();
/** Directory prefix -> shell and workspace package, longest first. */
const dirs = [];
for (const [shell, definition] of publicShells) {
  for (const pkg of definition.packages) {
    workspaces.set(pkg.name, { shell, entry: pkg.entry, dir: pkg.dir, mapping: pkg });
    dirs.push({ dir: `${pkg.dir}/`, shell, kind: definition.kind, workspace: pkg.name });
  }
  dirs.push({ dir: `${definition.dir}/`, shell, kind: definition.kind, workspace: undefined });
}
dirs.push({
  dir: `${publicDir}/orm-better-auth/`,
  shell: '@prisma/orm-better-auth',
  kind: 'integration',
  workspace: undefined,
});
dirs.sort((a, b) => b.dir.length - a.dir.length);
const placeOf = (file) => dirs.find((entry) => file.startsWith(entry.dir));

/** `@internal/contract/types` -> `@prisma/orm-framework/contract/types`. */
function publishedOf(specifier) {
  if (specifier.startsWith('@prisma/')) return specifier;
  const [scope, pkg, ...rest] = specifier.split('/');
  const owner = workspaces.get(`${scope}/${pkg}`);
  if (owner === undefined) return undefined;
  const tail = [owner.entry, rest.join('/')].filter(Boolean).join('/');
  return tail === '' ? owner.shell : `${owner.shell}/${tail}`;
}

/** The workspace package a published path of a target shell is built from. */
function workspaceOfPath(path) {
  const shell = shellOfSpecifier(path);
  const tail = path === shell ? '' : path.slice(shell.length + 1);
  let best;
  for (const [name, owner] of workspaces) {
    if (owner.shell !== shell) continue;
    if (owner.entry === '' || tail === owner.entry || tail.startsWith(`${owner.entry}/`))
      if (best === undefined || owner.entry.length > workspaces.get(best).entry.length) best = name;
  }
  return best;
}

/** A package-level path the build makes by re-exporting the package's subpaths, when the package has no root module. */
const aggregates = new Map();
for (const [name, owner] of workspaces) {
  if (!targetShells.includes(owner.shell) || owner.entry === '') continue;
  const manifest = JSON.parse(readFileSync(join(root, owner.dir, 'package.json'), 'utf8'));
  const exported = Object.keys(manifest.exports ?? {}).filter(
    (subpath) => subpath !== './package.json' && !/^\.\/test(\/|$)/.test(subpath),
  );
  const listed = owner.mapping.subpaths;
  if (exported.includes('.')) {
    // A root module that re-exports whole subpath modules is a package-level path for their names.
    const rootModule = join(root, owner.dir, 'src/index.ts');
    if (!existsSync(rootModule)) continue;
    const wholeModules = [
      ...readFileSync(rootModule, 'utf8').matchAll(/^export \* from '\.\/exports\/([\w-]+)';$/gm),
    ].map((match) => match[1]);
    if (wholeModules.length === 0) continue;
    if (listed !== undefined && !listed.includes('.')) continue;
    const members = wholeModules
      .filter((subpath) => exported.includes(`./${subpath}`))
      .filter((subpath) => listed === undefined || listed.includes(subpath))
      .map((subpath) => `${owner.shell}/${owner.entry}/${subpath}`);
    aggregates.set(`${owner.shell}/${owner.entry}`, { workspace: name, members });
    continue;
  }
  if (listed !== undefined && !listed.includes('.')) continue;
  const members = exported
    .map((subpath) => subpath.slice(2))
    .filter((subpath) => listed === undefined || listed.includes(subpath))
    .filter((subpath) => !(owner.mapping.outsideAggregate ?? []).includes(subpath))
    .map((subpath) => `${owner.shell}/${owner.entry}/${subpath}`);
  aggregates.set(`${owner.shell}/${owner.entry}`, { workspace: name, members });
}

// ---------------------------------------------------------------- rows

const rows = new Map();
const keyOf = (path, name) => `${path}\u0000${name}`;
for (const shell of targetShells) {
  for (const [path, entry] of apis.get(shell).paths) {
    for (const [name, named] of entry.names) {
      rows.set(keyOf(path, name), {
        package: shell,
        path,
        name,
        workspace: workspaceOfPath(path),
        aggregateOf: undefined,
        published: named.published,
        reexportOf: named.reexport ? `${named.reexport.from}#${named.reexport.name}` : undefined,
        lines: named.lines,
        importers: {},
        relativeUsers: [],
      });
    }
  }
}
for (const [path, aggregate] of aggregates) {
  for (const row of rows.values()) {
    if (row.path !== path) continue;
    const members = aggregate.members.filter((member) => rows.has(keyOf(member, row.name)));
    // A name of the root module that no published member has comes from a module the package does not publish, and is judged on its own.
    row.aggregateOf = members.length ? members : undefined;
  }
}

/** The rows of the target packages that an import of `name` from `specifier` reaches. */
function resolve(specifier, name, seen = new Set()) {
  const marker = keyOf(specifier, name);
  if (seen.has(marker)) return [];
  seen.add(marker);
  const shell = shellOfSpecifier(specifier);
  if (shell === undefined) return [];
  const entry = apis.get(shell).paths.get(specifier);
  if (entry === undefined) return [];
  const found = [];
  const named = entry.names.get(name);
  if (named !== undefined) {
    const row = rows.get(marker);
    if (row !== undefined) {
      found.push(row);
      for (const member of row.aggregateOf ?? []) found.push(rows.get(keyOf(member, name)));
    }
    if (named.reexport) found.push(...resolve(named.reexport.from, named.reexport.name, seen));
    return found;
  }
  for (const source of entry.everything) found.push(...resolve(source, name, seen));
  return found;
}

/** Every name an import of the whole of `specifier` reached at the baseline, whether or not the path still publishes it. */
function namesOf(specifier, seen = new Set()) {
  if (seen.has(specifier)) return [];
  seen.add(specifier);
  const shell = shellOfSpecifier(specifier);
  const entry = shell === undefined ? undefined : apis.get(shell).paths.get(specifier);
  if (entry === undefined) return [];
  return [...entry.names.keys(), ...entry.everything.flatMap((source) => namesOf(source, seen))];
}

// ---------------------------------------------------------------- files

const isTestFile = (file) =>
  /(^|\/)(test|tests|__tests__|test-d|fixtures)\//.test(file) ||
  /\.(test|test-d|spec|bench)\.[cm]?tsx?$/.test(file);
const isGenerated = (file) =>
  /(^|\/)(contract|end-contract|start-contract)\.d\.ts$/.test(file) ||
  /(^|\/)migration\.ts$/.test(file);
const isDoc = (file) => /\.(md|mdx|mdc)$/.test(file);
const isCode = (file) => /\.(ts|tsx|mts|cts|js|mjs|cjs|jsx)$/.test(file);

/**
 * The category of an import of a row's name by `file`. The tests of the slice contract read these:
 * `generated` and `generator` (rule 1); `app` (an application in this repository, not its tests or fixtures, which are `app-tests` and decide nothing), `docs`, `change-record` and `docs-site` (rule 2);
 * `ours:<shell>` (rule 3); `outside:<repo>` (rule 4). The others decide nothing: `self` and
 * `sibling:<workspace>` are imports from inside the row's own published package, which say how a
 * removal is done; `wholesale:<shell>` is an `export *` of the whole path by another package's
 * entrypoint, which the names it passes on are judged through. `tests` are the tests of the row's
 * own workspace package and `other-tests` are tests anywhere else; they decide where a removed name
 * moves.
 */
function categoryOf(file, row, specifier, how, whole) {
  const outside = /^wip\/repos\/([^/]+)\//.exec(file);
  if (outside) {
    if (outside[1] === 'web') return 'docs-site';
    if (isGenerated(file)) return 'generated';
    if (!isCode(file)) return `outside-docs:${outside[1]}`;
    return `outside:${outside[1]}`;
  }
  if (isGenerated(file)) return 'generated';
  if (APPLICATION_SCOPES.some((scope) => file.startsWith(`${scope}/`)))
    return isDoc(file) ? 'docs' : isTestFile(file) ? 'app-tests' : 'app';
  if (isDoc(file) || file.startsWith('docs/') || file.startsWith('skills')) {
    if (isChangeRecord(file)) return 'change-record';
    return specifier.startsWith('@internal/') ? 'maintainer-docs' : 'docs';
  }
  if (file.startsWith('upgrade-instructions/')) return 'change-record';
  // The repository's own scripts import workspace packages by name: they need a name on a workspace path, not a published one.
  if (/^(scripts|tools)\//.test(file) && !isTestFile(file)) return 'sibling:repository scripts';
  if (!file.startsWith('packages/'))
    return isTestFile(file) || file.startsWith('test/')
      ? whole
        ? 'whole-path-tests'
        : 'other-tests'
      : 'tooling';
  if (how === 'generator') return 'generator';
  const place = placeOf(file);
  // A test that mocks or imports a whole path uses none of its names in particular.
  if (isTestFile(file) && whole) return 'whole-path-tests';
  if (isTestFile(file))
    return place?.workspace !== undefined && place.workspace === row.workspace
      ? 'tests'
      : 'other-tests';
  if (place === undefined) return 'tooling';
  if (place.shell === row.package)
    return place.workspace === row.workspace || place.workspace === undefined
      ? 'self'
      : `sibling:${place.workspace}`;
  if (how === 'wholesale' && /\/exports\//.test(file)) return `wholesale:${place.shell}`;
  return `ours:${place.shell}`;
}

// ---------------------------------------------------------------- imports

const namespaceFallbacks = new Map();
const unresolved = new Map();

/** Imports in a parsed file: [{ specifier, names: string[] | '*', how }]. */
function importsOf(sourceFile) {
  const found = [];
  const namespaces = new Map();
  const literal = (node) =>
    node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
      ? node.text
      : undefined;
  const bindingNames = (pattern) =>
    pattern.elements.some((element) => element.dotDotDotToken)
      ? ALL
      : pattern.elements.map((element) =>
          (element.propertyName ?? element.name).getText(sourceFile),
        );
  // `const x = await import('m')`, `const { a } = require('m')`, `(await import('m')).a`.
  function dynamicUse(call, specifier) {
    let node = call;
    if (ts.isAwaitExpression(node.parent)) node = node.parent;
    while (ts.isParenthesizedExpression(node.parent)) node = node.parent;
    const parent = node.parent;
    if (ts.isVariableDeclaration(parent) && parent.initializer === node) {
      if (ts.isObjectBindingPattern(parent.name))
        return found.push({ specifier, names: bindingNames(parent.name), how: 'import' });
      if (ts.isIdentifier(parent.name)) return namespaces.set(parent.name.text, specifier);
    }
    if (ts.isPropertyAccessExpression(parent) && parent.expression === node)
      return found.push({ specifier, names: [parent.name.text], how: 'import' });
    found.push({ specifier, names: ALL, how: 'import' });
  }
  function visit(node) {
    if (ts.isImportDeclaration(node)) {
      const specifier = literal(node.moduleSpecifier);
      const clause = node.importClause;
      if (specifier && clause) {
        const names = [];
        if (clause.name) names.push('default');
        const bindings = clause.namedBindings;
        if (bindings && ts.isNamespaceImport(bindings))
          namespaces.set(bindings.name.text, specifier);
        else if (bindings)
          for (const element of bindings.elements)
            names.push((element.propertyName ?? element.name).text);
        if (names.length) found.push({ specifier, names, how: 'import' });
      }
    } else if (ts.isExportDeclaration(node)) {
      const specifier = literal(node.moduleSpecifier);
      if (specifier) {
        const clause = node.exportClause;
        if (clause === undefined) found.push({ specifier, names: ALL, how: 'wholesale' });
        else if (ts.isNamespaceExport(clause)) found.push({ specifier, names: ALL, how: 'import' });
        else
          found.push({
            specifier,
            names: clause.elements.map((element) => (element.propertyName ?? element.name).text),
            how: 'import',
          });
      }
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference)
    ) {
      const specifier = literal(node.moduleReference.expression);
      if (specifier) namespaces.set(node.name.text, specifier);
    } else if (ts.isCallExpression(node)) {
      const specifier = literal(node.arguments[0]);
      const callee = node.expression;
      if (specifier && callee.kind === ts.SyntaxKind.ImportKeyword) dynamicUse(node, specifier);
      else if (specifier && ts.isIdentifier(callee) && callee.text === 'require')
        dynamicUse(node, specifier);
      else if (
        specifier &&
        ts.isPropertyAccessExpression(callee) &&
        /^(importActual|importMock|requireActual)$/.test(callee.name.text)
      )
        found.push({ specifier, names: ALL, how: 'import' });
    } else if (ts.isImportTypeNode(node)) {
      const argument = node.argument;
      const specifier =
        ts.isLiteralTypeNode(argument) && ts.isStringLiteral(argument.literal)
          ? argument.literal.text
          : undefined;
      if (specifier) {
        let qualifier = node.qualifier;
        while (qualifier && ts.isQualifiedName(qualifier)) qualifier = qualifier.left;
        found.push({ specifier, names: qualifier ? [qualifier.text] : ALL, how: 'import' });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  // A namespace binding counts the names read from it; any other use of it counts the whole path.
  if (namespaces.size) {
    const used = new Map([...namespaces.keys()].map((name) => [name, new Set()]));
    const escaped = new Set();
    function walk(node) {
      if (ts.isIdentifier(node) && used.has(node.text)) {
        const parent = node.parent;
        if (ts.isPropertyAccessExpression(parent) && parent.expression === node)
          used.get(node.text).add(parent.name.text);
        else if (ts.isQualifiedName(parent) && parent.left === node)
          used.get(node.text).add(parent.right.text);
        else if (
          ts.isElementAccessExpression(parent) &&
          parent.expression === node &&
          ts.isStringLiteral(parent.argumentExpression)
        )
          used.get(node.text).add(parent.argumentExpression.text);
        else if (
          !(ts.isNamespaceImport(parent) || ts.isImportEqualsDeclaration(parent)) &&
          !(ts.isVariableDeclaration(parent) && parent.name === node)
        )
          escaped.add(node.text);
      }
      ts.forEachChild(node, walk);
    }
    walk(sourceFile);
    for (const [binding, specifier] of namespaces) {
      const escapes = escaped.has(binding);
      found.push({
        specifier,
        names: escapes ? ALL : [...used.get(binding)],
        how: escapes ? 'namespace-escapes' : 'import',
      });
    }
  }
  return found;
}

const importPattern =
  /\b(?:import|export)\s+(type\s+)?(?:(\*)\s+as\s+[\w$]+|\*|([\w$]+)?\s*,?\s*\{([^}]*)\}|([\w$]+))\s+from\s+['"]([^'"$`]+)['"]/g;
/** Imports written as text: in a template file, a generator's strings, or a document that is not code. */
function importsInText(text, how) {
  const found = [];
  for (const match of text.matchAll(importPattern)) {
    const [, , star, defaultName, braces, single, specifier] = match;
    if (star || (!braces && !single && !defaultName)) {
      found.push({ specifier, names: ALL, how });
      continue;
    }
    const names = [];
    if (defaultName || single) names.push('default');
    for (const part of (braces ?? '').split(',')) {
      const name = part
        .trim()
        .replace(/^type\s+/, '')
        .split(/\s+as\s+/)[0]
        .trim();
      if (/^[\w$]+$/.test(name)) names.push(name);
    }
    found.push({ specifier, names, how });
  }
  return found;
}

const fence = /^(\s*)(```|~~~)\s*([\w-]*)[^\n]*\n([\s\S]*?)^\1\2\s*$/gm;
const pathMention =
  /@(?:prisma\/orm-[a-z0-9-]+|internal\/[a-z0-9-]+)(?:\/[a-z0-9](?:[a-z0-9/_-]*[a-z0-9])?)?/g;
const backticked = /`([A-Za-z_$][\w$]*)[^`\n]*`/g;

/**
 * Names a document mentions without an import: a backticked name, or a name in a code block, in a paragraph that also names a published path (or the workspace package the build maps to one), with the code block that follows the paragraph.
 */
function mentionsInDocument(text) {
  const found = [];
  const units = [];
  let at = 0;
  for (const block of text.matchAll(fence)) {
    const paragraphs = text.slice(at, block.index).split(/\n\s*\n/);
    const last = paragraphs.pop() ?? '';
    units.push(...paragraphs.map((prose) => ({ prose, code: '' })));
    units.push({ prose: last, code: block[4] });
    at = block.index + block[0].length;
  }
  units.push(
    ...text
      .slice(at)
      .split(/\n\s*\n/)
      .map((prose) => ({ prose, code: '' })),
  );
  for (const { prose, code } of units) {
    const specifiers = new Set(
      [...`${prose}\n${code}`.matchAll(pathMention)].map((match) => match[0]),
    );
    if (specifiers.size === 0) continue;
    const names = new Set([...prose.matchAll(backticked)].map((match) => match[1]));
    for (const match of code.matchAll(identifier)) names.add(match[0]);
    for (const specifier of specifiers) found.push({ specifier, names: [...names], how: 'prose' });
  }
  return found;
}

function importsOfFile(file, text) {
  const ext = file.split('.').pop();
  if (/^(md|mdx|mdc)$/.test(ext)) {
    const found = [];
    for (const block of text.matchAll(fence)) {
      if (!/^(ts|tsx|typescript|js|jsx|javascript|mts|mjs|cts|cjs|)$/.test(block[3])) continue;
      found.push(
        ...importsOf(ts.createSourceFile('block.tsx', block[4], ts.ScriptTarget.Latest, true)),
      );
    }
    found.push(...mentionsInDocument(text));
    return found;
  }
  if (!/^(ts|tsx|mts|cts|js|mjs|cjs|jsx)$/.test(ext)) return importsInText(text, 'import');
  const sourceFile = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found = importsOf(sourceFile);
  // A generator writes an import as text: the names a template string imports from a published path.
  if (file.startsWith('packages/') && !isTestFile(file)) {
    const visitStrings = (node) => {
      // An import requirement a generator renders: `{ moduleSpecifier, symbol: 'Contract' }`. The module is usually a variable naming one of the facade's modules.
      if (
        ts.isPropertyAssignment(node) &&
        node.name.getText(sourceFile) === 'symbol' &&
        ts.isStringLiteral(node.initializer)
      )
        found.push({ specifier: facadeModules, names: [node.initializer.text], how: 'generator' });
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
        found.push(...importsInText(node.text, 'generator'));
      else if (ts.isTemplateExpression(node))
        found.push(
          ...importsInText(
            [node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join('\u0000'),
            'generator',
          ),
        );
      ts.forEachChild(node, visitStrings);
    };
    visitStrings(sourceFile);
  }
  return found;
}

/** Stands for every path of every facade: where a generator's import requirement names no literal module. */
const facadeModules = '<a facade module>';
const facadePaths = [...publicShells]
  .filter(([, definition]) => definition.kind === 'facade')
  .flatMap(([shell]) => [...(apis.get(shell)?.paths.keys() ?? [])]);

function record(file, text) {
  for (const { specifier, names, how } of importsOfFile(file, text)) {
    if (specifier === facadeModules) {
      for (const name of names)
        for (const row of new Set(facadePaths.flatMap((path) => resolve(path, name)))) {
          const files = row.importers.generator ?? [];
          row.importers.generator = files;
          if (!files.includes(file)) files.push(file);
        }
      continue;
    }
    if (!/^@(prisma\/orm|internal)/.test(specifier)) continue;
    if (how === 'generator' && !specifier.startsWith('@prisma/')) continue;
    const published = publishedOf(specifier);
    if (published === undefined) continue;
    const shell = shellOfSpecifier(published);
    if (shell === undefined || !apis.get(shell).paths.has(published)) continue;
    const list = names === ALL ? namesOf(published) : names;
    if (names === ALL && how !== 'wholesale') {
      const reason =
        how === 'namespace-escapes'
          ? 'a namespace binding used as a value'
          : 'an import of the whole path';
      const entry = namespaceFallbacks.get(published) ?? { reasons: new Set(), files: new Set() };
      entry.reasons.add(reason);
      entry.files.add(file);
      namespaceFallbacks.set(published, entry);
    }
    for (const name of new Set(list)) {
      const reached = resolve(published, name);
      if (reached.length === 0) {
        if (names !== ALL && how !== 'prose' && targetShells.includes(shell)) {
          const key = `${published}#${name}`;
          unresolved.set(key, [...new Set([...(unresolved.get(key) ?? []), file])]);
        }
        continue;
      }
      for (const row of new Set(reached)) {
        const category = categoryOf(file, row, specifier, how, names === ALL);
        const files = row.importers[category] ?? [];
        row.importers[category] = files;
        if (!files.includes(file)) files.push(file);
      }
    }
  }
}

const scanned = /\.(ts|tsx|mts|cts|js|mjs|cjs|jsx|md|mdx|mdc|hbs|tmpl|vue|svelte|astro)$/;
/** The repository's files at the baseline commit: the census counts the users the names had before this project removed any. */
const tracked = execFileSync('git', ['ls-tree', '-r', '--name-only', baseline], {
  cwd: root,
  encoding: 'utf8',
  maxBuffer: 1 << 28,
})
  .split('\n')
  .filter((file) => scanned.test(file) && !file.startsWith('projects/') && file !== 'CHANGELOG.md');
const baselineText = new Map();
{
  const output = execFileSync('git', ['cat-file', '--batch'], {
    cwd: root,
    input: tracked.map((file) => `${baseline}:${file}`).join('\n'),
    maxBuffer: 1 << 30,
  });
  let at = 0;
  for (const file of tracked) {
    const headerEnd = output.indexOf(10, at);
    const size = Number(output.subarray(at, headerEnd).toString('utf8').split(' ')[2]);
    baselineText.set(file, output.subarray(headerEnd + 1, headerEnd + 1 + size).toString('utf8'));
    at = headerEnd + 1 + size + 1;
  }
}
for (const file of tracked) {
  const text = baselineText.get(file);
  if (!/@(prisma\/orm|internal)/.test(text)) continue;
  record(file, text);
}

function walk(dir, visit) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.git', 'dist', '.next', 'build', '.turbo'].includes(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, visit);
    else if (scanned.test(entry.name) && statSync(full).size < 2_000_000) visit(full);
  }
}
const missingRepos = [];
for (const repo of outsideRepos) {
  const dir = join(root, 'wip/repos', repo);
  if (!existsSync(dir)) {
    missingRepos.push(repo);
    continue;
  }
  walk(dir, (full) => {
    const text = readFileSync(full, 'utf8');
    if (text.includes('@prisma/orm')) record(full.slice(root.length + 1), text);
  });
}

// ---------------------------------------------------------------- relative imports inside a workspace package

/** Names a module of a workspace package imports from another of its modules by a relative path, outside its entrypoints and tests. */
for (const [name, owner] of workspaces) {
  if (!targetShells.includes(owner.shell)) continue;
  const used = new Map();
  for (const file of tracked) {
    if (!file.startsWith(`${owner.dir}/src/`) || isTestFile(file) || /\/exports\//.test(file))
      continue;
    if (!/\.(ts|tsx|mts|cts)$/.test(file)) continue;
    const sourceFile = ts.createSourceFile(
      file,
      baselineText.get(file),
      ts.ScriptTarget.Latest,
      true,
    );
    for (const { specifier, names } of importsOf(sourceFile)) {
      if (!specifier.startsWith('.')) continue;
      for (const imported of names === ALL ? [] : names)
        used.set(imported, [...new Set([...(used.get(imported) ?? []), file])]);
    }
  }
  for (const row of rows.values())
    if (row.workspace === name) row.relativeUsers = used.get(row.name) ?? [];
}

// ---------------------------------------------------------------- signatures

/** The names a declaration's lines refer to: not its own name, member and parameter names, or string literals. */
function referencesOf(lines, own) {
  const names = new Set();
  for (const line of lines) {
    const text = line
      // A template literal type names the types it interpolates, such as `${typeof CONNECTION}`.
      .replace(/`((?:[^`\\]|\\.)*)`/g, (_, body) =>
        [...body.matchAll(/\$\{([^}]*)\}/g)].map((match) => ` ${match[1]} `).join(''),
      )
      .replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g, '')
      .replace(/\b(property|method|getter|setter|accessor) [\w$]+/g, '')
      .replace(/\.[\w$]+/g, '');
    for (const match of text.matchAll(identifier)) {
      const after = text.slice(match.index + match[0].length);
      if (/^\??:/.test(after)) continue;
      if (match[0] !== own) names.add(match[0]);
    }
  }
  return [...names];
}

const signatures = {};
for (const shell of targetShells) {
  const { notExported } = apis.get(shell);
  signatures[shell] = {
    notExported: Object.fromEntries(
      [...notExported].map(([name, lines]) => [name, referencesOf(lines, name)]),
    ),
    notExportedLines: Object.fromEntries(notExported),
  };
  for (const row of rows.values())
    if (row.package === shell && !row.reexportOf)
      row.references = referencesOf(row.lines, row.name);
}
/**
 * Names of a target package that a GA package's published declarations name, where that package declares no name of its own by that word. They are followed through the declarations that package does not export, since its declaration files carry those too. Its built declaration files say which path each word is imported from; a word they do not import is recorded without a path.
 */
/** A package's built declaration files: each word they import, with the name and path it imports it as. */
function declarationImports(shell) {
  const imports = new Map();
  const visit = (dir) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) visit(full);
      else if (entry.name.endsWith('.d.mts'))
        for (const match of readFileSync(full, 'utf8').matchAll(
          /import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+"([^"]+)"/g,
        ))
          for (const part of match[1].split(',')) {
            const [name, alias] = part
              .trim()
              .replace(/^type\s+/, '')
              .split(/\s+as\s+/);
            if (!name) continue;
            const word = alias ?? name;
            imports.set(word, [...(imports.get(word) ?? []), { name, path: match[2] }]);
          }
    }
  };
  visit(join(root, publicDir, shell.replace('@prisma/', ''), 'dist'));
  return imports;
}
const gaShells = [...packageLevels].filter(([, level]) => level === 'ga').map(([name]) => name);
for (const shell of targetShells) {
  const exported = new Set(
    [...rows.values()].filter((row) => row.package === shell).map((row) => row.name),
  );
  const namedBy = {};
  const add = (name, other, path) => {
    const entry = namedBy[name] ?? { packages: [], paths: [] };
    if (!entry.packages.includes(other)) entry.packages.push(other);
    if (path !== undefined && !entry.paths.includes(path)) entry.paths.push(path);
    namedBy[name] = entry;
  };
  for (const other of gaShells) {
    if (other === shell || !apis.has(other)) continue;
    const api = apis.get(other);
    const imported = declarationImports(other);
    const own = new Set([...api.notExported.keys()]);
    for (const entry of api.paths.values())
      for (const [name, named] of entry.names) if (!named.reexport) own.add(name);
    const pending = [];
    for (const entry of api.paths.values())
      for (const [name, named] of entry.names)
        if (!named.reexport) pending.push(...referencesOf(named.lines, name));
    const followed = new Set();
    while (pending.length) {
      const reference = pending.pop();
      if (own.has(reference)) {
        if (!api.notExported.has(reference) || followed.has(reference)) continue;
        followed.add(reference);
        pending.push(...referencesOf(api.notExported.get(reference), reference));
        continue;
      }
      const sources = (imported.get(reference) ?? []).filter(
        (source) => shellOfSpecifier(source.path) === shell,
      );
      if (sources.length) for (const source of sources) add(source.name, other, source.path);
      else if (exported.has(reference)) add(reference, other, undefined);
    }
  }
  signatures[shell].namedByOtherPackages = namedBy;
}

// ---------------------------------------------------------------- output

mkdirSync(join(root, 'wip/ga5'), { recursive: true });
const outsideCommits = Object.fromEntries(
  outsideRepos
    .filter((repo) => !missingRepos.includes(repo))
    .map((repo) => [
      repo,
      execFileSync('git', ['-C', join(root, 'wip/repos', repo), 'rev-parse', 'HEAD'], {
        encoding: 'utf8',
      }).trim(),
    ]),
);
const out = {
  baseline,
  outsideCommits,
  apiHashes: Object.fromEntries(
    targetShells.map((shell) => [
      shell,
      createHash('sha256')
        .update(readFileSync(join(root, apiFileOf(shell))))
        .digest('hex'),
    ]),
  ),
  levels: Object.fromEntries(packageLevels),
  missingRepos,
  aggregates: Object.fromEntries(aggregates),
  signatures,
  namespaceFallbacks: Object.fromEntries(
    [...namespaceFallbacks].map(([path, entry]) => [
      path,
      { reasons: [...entry.reasons], files: [...entry.files] },
    ]),
  ),
  unresolved: Object.fromEntries(unresolved),
  rows: [...rows.values()],
};
writeFileSync(
  join(root, `wip/ga5/name-census-${target.replace('@prisma/orm-', '')}.json`),
  JSON.stringify(out, null, 1),
);
const targetFallbacks = [...namespaceFallbacks.keys()].filter((path) =>
  targetShells.includes(shellOfSpecifier(path)),
);
console.log(
  `${rows.size} names on ${new Set([...rows.values()].map((row) => row.path)).size} paths; ` +
    `${targetFallbacks.length} target paths counted whole by an import we cannot read name by name; ` +
    `${unresolved.size} imported names not on their path` +
    (missingRepos.length ? `; missing clones: ${missingRepos.join(', ')}` : ''),
);
