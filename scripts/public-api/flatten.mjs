// Turns one package's API into the sorted lines of its api.txt. The TypeScript compiler
// (read-exports.mjs) says what each import path exports, under which names; API Extractor's
// models give the declarations' text and their members, and the types signatures use.

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { ApiItemKind, ApiPackage } from '@microsoft/api-extractor-model';
import ts from 'typescript';
import { compareCodeUnits } from './api-lines.mjs';
import { normalizeTypes, renderNode, TypeTextError } from './normalize-type.mjs';
import { readExports } from './read-exports.mjs';

export class ApiListError extends Error {}

const WHITESPACE = new Set([ts.SyntaxKind.WhitespaceTrivia, ts.SyntaxKind.NewLineTrivia]);
const LITERALS = new Set([
  ts.SyntaxKind.StringLiteral,
  ts.SyntaxKind.NoSubstitutionTemplateLiteral,
  ts.SyntaxKind.TemplateHead,
  ts.SyntaxKind.TemplateMiddle,
  ts.SyntaxKind.TemplateTail,
]);
const COMMENTS = new Set([
  ts.SyntaxKind.SingleLineCommentTrivia,
  ts.SyntaxKind.MultiLineCommentTrivia,
]);

// Collapses whitespace between tokens to one space; the text of string and template literals is
// kept as it is, except that a line break in it is written `\n`, so every item stays on one line.
// Tokens are TypeScript's own: a `}` that closes a template's `${…}` is scanned again as the rest
// of the template.
// A line comment would end the line it is joined onto, hiding the code after it.
const asBlockComment = (token, text) =>
  token === ts.SyntaxKind.SingleLineCommentTrivia
    ? `/* ${text.slice(2).trim().replaceAll('*/', '* /')} */`
    : text;

export function oneLine(text) {
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    false,
    ts.LanguageVariant.Standard,
    text,
  );
  const open = [];
  let result = '';
  let spaced = false;
  for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
    if (WHITESPACE.has(token)) {
      if (!spaced) result += ' ';
      spaced = true;
      continue;
    }
    spaced = false;
    if (COMMENTS.has(token)) {
      result += asBlockComment(token, scanner.getTokenText()).replace(/\s+/g, ' ');
      continue;
    }
    if (token === ts.SyntaxKind.OpenBraceToken) open.push('brace');
    if (token === ts.SyntaxKind.TemplateHead) open.push('template');
    if (token === ts.SyntaxKind.CloseBraceToken) {
      if (open.pop() === 'template') {
        token = scanner.reScanTemplateToken(false);
        if (token === ts.SyntaxKind.TemplateMiddle) open.push('template');
      }
    }
    const tokenText = scanner.getTokenText();
    result += LITERALS.has(token)
      ? tokenText.replaceAll('\r', '\\r').replaceAll('\n', '\\n')
      : tokenText;
  }
  return result.trim();
}

const withoutBundlerSuffix = (name) => name.replace(/\$\d+$/, '');
const IDENTIFIER = /^[A-Za-z0-9_$]+$/;
const TOP_LEVEL_REFERENCE = /^(@?[^!]+)!~?([A-Za-z0-9_$]+):[a-z]+(\(\d+\))?$/;
const DECLARATION_HEAD =
  /^((?:export )?(?:declare )?(?:abstract )?(?:type|interface|class|function|const enum|const|let|var|enum|namespace|module) )([A-Za-z0-9_$]+)/;
const BARE_HEAD = /^([A-Za-z0-9_$]+)(?=[:<(?])/;
const MEMBER_MODIFIERS = /^((readonly|static|protected|abstract|public|declare|override) )+/;

const CONTAINER_WORDS = {
  [ApiItemKind.Class]: 'class',
  [ApiItemKind.Interface]: 'interface',
  [ApiItemKind.Namespace]: 'namespace',
  [ApiItemKind.Enum]: 'enum',
};

const MEMBER_KIND_WORDS = {
  [ApiItemKind.PropertySignature]: 'property',
  [ApiItemKind.Property]: 'property',
  [ApiItemKind.MethodSignature]: 'method',
  [ApiItemKind.Method]: 'method',
  [ApiItemKind.CallSignature]: 'call signature',
  [ApiItemKind.ConstructSignature]: 'construct signature',
  [ApiItemKind.IndexSignature]: 'index signature',
  [ApiItemKind.EnumMember]: 'member',
};

const isTopLevel = (item) =>
  item.parent?.kind === ApiItemKind.EntryPoint || item.parent?.kind === ApiItemKind.Namespace;

function declaredName(item) {
  const text = oneLine(item.excerpt.text);
  return DECLARATION_HEAD.exec(text)?.[2] ?? BARE_HEAD.exec(text)?.[1] ?? item.displayName;
}

// A declaration is identified by the file API Extractor records for it and its declared name,
// so the halves of a merged declaration (a class and an interface of one name) are one. Items
// whose canonical references differ only in their kind are halves of one declaration too, even
// when the source maps give them different files; loadModels gives them one key.
const sharedKeys = new WeakMap();
const ownKey = (item) => `${item.fileUrlPath ?? ''}\0${declaredName(item)}`;
const declarationKey = (item) => sharedKeys.get(item) ?? ownKey(item);
const withoutKind = (reference) => reference.replace(/:[a-z]+(\(\d+\))?$/, '');

function shareKeysOfHalves(items) {
  const halves = new Map();
  for (const item of items) {
    const reference = withoutKind(item.canonicalReference.toString());
    halves.set(reference, [...(halves.get(reference) ?? []), item]);
  }
  for (const group of halves.values()) {
    const key = group.map(ownKey).sort(compareCodeUnits)[0];
    for (const item of group) sharedKeys.set(item, key);
  }
}

// Prints an item's declaration text. `nameOf` gives the printed name of a top-level item of
// this package from its canonical reference, and `ownName` the name this item is printed under.
function excerptText(item, nameOf, ownName) {
  let text = '';
  for (const token of item.excerpt.spannedTokens) {
    const reference = token.kind === 'Reference' ? token.canonicalReference?.toString() : undefined;
    if (reference === undefined || !IDENTIFIER.test(token.text)) {
      text += token.text;
      continue;
    }
    const afterImport = /import\("[^"]*"\)\.$/.exec(text);
    const local = nameOf(reference, token.text, {
      afterDot: text.endsWith('.'),
      afterImport: afterImport !== null,
    });
    if (local !== undefined && afterImport) text = text.slice(0, afterImport.index);
    const external = TOP_LEVEL_REFERENCE.exec(reference);
    text +=
      local ??
      (external && token.text.includes('$') ? withoutBundlerSuffix(external[2]) : token.text);
  }
  text = oneLine(text)
    .replace(/^(export )?(declare )?/, '')
    .replace(/;$/, '');
  if (!isTopLevel(item)) return text;
  const head = DECLARATION_HEAD.exec(text);
  if (head)
    return `${head[1].replace(/^(export )?(declare )?/, '')}${ownName}${text.slice(head[0].length)}`;
  const bare = BARE_HEAD.exec(text);
  return bare ? `${ownName}${text.slice(bare[0].length)}` : text;
}

function signature(item, nameOf, ownName, options) {
  const text = excerptText(item, nameOf, ownName);
  if (item.kind === ApiItemKind.Variable) {
    return normalizeTypes(`${item.isReadonly ? 'const' : 'let'} ${text}`, 'declaration', options);
  }
  if (item.kind === ApiItemKind.Function && !text.startsWith('function ')) {
    return normalizeTypes(`const ${text}`, 'declaration', options);
  }
  return normalizeTypes(text, 'declaration', options);
}

function memberContext(item) {
  if (item.kind === ApiItemKind.EnumMember) return 'enum member';
  return item.parent?.kind === ApiItemKind.Class ? 'class member' : 'interface member';
}

function memberLine(item, nameOf, options) {
  const text = normalizeTypes(
    excerptText(item, nameOf, item.displayName),
    memberContext(item),
    options,
  ).replace(MEMBER_MODIFIERS, '');
  const words = [];
  if (item.isStatic) words.push('static');
  if (item.isAbstract) words.push('abstract');
  if (item.isProtected) words.push('protected');
  if (item.isReadonly) words.push('readonly');
  if ('isOptional' in item) words.push(item.isOptional ? 'optional' : 'required');
  if (item.kind !== ApiItemKind.Constructor) words.push(MEMBER_KIND_WORDS[item.kind] ?? item.kind);
  return [...words, text].join(' ');
}

class LineSet {
  #origins = new Map();

  add(line, origin) {
    const previous = this.#origins.get(line);
    if (previous !== undefined && previous !== origin) {
      throw new ApiListError(
        `two different items give the line "${line}" (${previous} and ${origin}). Rename one of them, or teach scripts/public-api/flatten.mjs to tell them apart.`,
      );
    }
    this.#origins.set(line, origin);
  }

  sorted() {
    return [...this.#origins.keys()].sort(compareCodeUnits);
  }
}

// Emits the lines of one item and its members. `ownName` is null for a member. With
// `keepImportModules`, types keep the module of an `import("…")` reference, to compare
// declarations. `marker` goes before the item's own line only, not its members'.
function emitItem(
  item,
  { prefix, context, ownName, nameOf, origin, lines, keepImportModules, qualify, marker = '' },
) {
  const itemOrigin = `${origin} ${item.canonicalReference.toString()}`;
  const options = { keepImportModules, qualify };
  let own;
  try {
    own =
      ownName === null
        ? `${context}${memberLine(item, nameOf, options)}`
        : `${context}${signature(item, nameOf, ownName, options)}`;
  } catch (error) {
    if (!(error instanceof TypeTextError)) throw error;
    throw new ApiListError(`${prefix}${item.canonicalReference.toString()}: ${error.message}`);
  }
  lines.add(`${prefix}${marker}${own}`, itemOrigin);
  if (item.tsdocComment?.deprecatedBlock) {
    lines.add(`${prefix}deprecated: ${marker}${own}`, itemOrigin);
  }
  const containerWord = CONTAINER_WORDS[item.kind];
  if (!containerWord) return;
  const childContext = `${context}${containerWord} ${ownName ?? item.displayName}, `;
  const inNamespace = item.kind === ApiItemKind.Namespace;
  for (const member of item.members) {
    emitItem(member, {
      prefix,
      context: childContext,
      ownName: inNamespace ? member.displayName : null,
      nameOf,
      origin,
      lines,
      keepImportModules,
      qualify,
    });
  }
}

function loadModels(entryPoints) {
  return [...entryPoints]
    .sort((a, b) => compareCodeUnits(a.subpath, b.subpath))
    .map((entryPoint) => {
      const model = ApiPackage.loadFromJsonFile(entryPoint.modelFile).entryPoints[0];
      const byReference = new Map(
        model.members.map((item) => [item.canonicalReference.toString(), item]),
      );
      shareKeysOfHalves(model.members);
      return { ...entryPoint, packageName: model.parent.name, items: model.members, byReference };
    });
}

// One spelling for a module, whichever way a reference, a specifier or a package.json names it:
// `fs` and `node:fs` are `node:fs`, `@types/pg` is `pg`, and a subpath is dropped.
function sameModule(module) {
  if (module === undefined) return undefined;
  const bare = module.replace(/^node:/, '');
  if (builtinModules.includes(bare)) return `node:${bare}`;
  return moduleUsersImport(packageOfSpecifier(module));
}

// The package an import specifier names: `@scope/name` or `name`, without a subpath.
function packageOfSpecifier(specifier) {
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

// The module users import for a package's types: DefinitelyTyped's `@types/pg` types `pg`, and
// `@types/babel__core` types `@babel/core`.
export function moduleUsersImport(module) {
  const typed = /^@types\/(.+)$/.exec(module)?.[1];
  if (typed === undefined) return module;
  const [scope, name] = typed.split('__');
  return name === undefined ? scope : `@${scope}/${name}`;
}

// The package or module a canonical reference names: `mongodb` in `mongodb!MongoClient:class`,
// `node:fs` in `!"\"node:fs\"".ReadStream:class`. A global type has none.
function moduleOf(reference) {
  const bang = reference.indexOf('!');
  if (bang > 0) return reference.slice(0, bang);
  return /^!"\\"([^"\\]+)\\""/.exec(reference)?.[1];
}

// Kinds of declaration that are a value as well as a type, so exporting them type-only matters.
const VALUE_KINDS = new Set([
  ApiItemKind.Class,
  ApiItemKind.Enum,
  ApiItemKind.Variable,
  ApiItemKind.Function,
  ApiItemKind.Namespace,
]);

const AE_SIGNATURE_KEYS = {
  [ApiItemKind.CallSignature]: '__call',
  [ApiItemKind.ConstructSignature]: '__new',
  [ApiItemKind.IndexSignature]: '__index',
  [ApiItemKind.Constructor]: '__constructor',
};

const memberKeyOf = (member) =>
  `${member.isStatic ? 'static ' : ''}${AE_SIGNATURE_KEYS[member.kind] ?? member.displayName.replace(/^(["'])(.*)\1$/, '$2')}`;

function forEachItem(items, visit) {
  for (const item of items) {
    visit(item);
    if (item.members) forEachItem(item.members, visit);
  }
}

// Matches each item API Extractor marks exported to the symbol TypeScript exports it as: by the
// declared name, and by the export name where two exported declarations share a declared name.
// API Extractor adds `_2` to a name a global also has.
function matchExports(model, info, problems) {
  const groups = [...info.groups.values()];
  const exported = new Map();
  for (const item of model.items) {
    if (!item.isExported) continue;
    let candidates = groups.filter((group) => group.declaredNames.has(declaredName(item)));
    if (candidates.length > 1) {
      const names = [item.displayName, item.displayName.replace(/_\d+$/, '')];
      candidates = candidates.filter((group) => names.some((name) => group.names.includes(name)));
    }
    if (candidates.length !== 1) {
      problems.push(
        `${model.subpath}: API Extractor lists ${item.displayName}, which matches ${candidates.length} exports TypeScript sees`,
      );
      continue;
    }
    candidates[0].items.push(item);
    exported.set(item, candidates[0]);
  }
  for (const group of groups) {
    const named = group.names.filter((name) => name !== 'default').sort(compareCodeUnits);
    group.referenceName = named[0] ?? withoutBundlerSuffix([...group.declaredNames][0]);
  }
  return exported;
}

const CONTAINER_KINDS = {
  [ApiItemKind.Class]: 'class',
  [ApiItemKind.Interface]: 'interface',
  [ApiItemKind.Enum]: 'enum',
  [ApiItemKind.Namespace]: 'namespace',
};

// Compares the members API Extractor gives the items of one declaration (a class and an
// interface of one name are two items) with the public members TypeScript sees in it, and does the
// same inside namespaces. `symbols` are the declarations the items can be; several are allowed
// only when they are copies with the same members.
function memberProblems(items, symbols, label, memberKeysOf, location = undefined) {
  const kinds = [...new Set(items.map((item) => CONTAINER_KINDS[item.kind]).filter(Boolean))];
  if (kinds.length === 0) return [];
  const keysOf = (symbol) => {
    const keys = kinds.flatMap((kind) => [...(memberKeysOf(symbol, kind) ?? [])]);
    return [...new Set(keys)].sort(compareCodeUnits);
  };
  if (symbols.length === 0) {
    const where = location
      ? ` in ${location}, the file API Extractor records for it. If API Extractor changed how it names that file, update containersByLocation in scripts/public-api/read-exports.mjs`
      : '';
    return [`${label} has no declaration this script can find${where}`];
  }
  const expected = keysOf(symbols[0]);
  if (symbols.some((symbol) => keysOf(symbol).join('\0') !== expected.join('\0'))) {
    return [
      `${label} matches ${symbols.length} different declarations, so its members cannot be checked`,
    ];
  }
  const listed = new Set(items.flatMap((item) => (item.members ?? []).map(memberKeyOf)));
  const problems = expected
    .filter((key) => !listed.has(key))
    .map((key) => `member ${label}.${key} has no line`);
  const inner = new Map();
  for (const item of items) {
    if (item.kind !== ApiItemKind.Namespace) continue;
    for (const member of item.members) {
      inner.set(member.displayName, [...(inner.get(member.displayName) ?? []), member]);
    }
  }
  for (const [name, members] of inner) {
    const symbol = symbols[0].exports?.get(ts.escapeLeadingUnderscores(name));
    if (symbol)
      problems.push(...memberProblems(members, [symbol], `${label}.${name}`, memberKeysOf));
  }
  return problems;
}

// Names of types from elsewhere (other packages, the standard library) that the lines refer to.
function externalNames(models, packageName) {
  const names = new Set();
  for (const model of models) {
    forEachItem(model.items, (item) => {
      for (const token of item.excerpt?.spannedTokens ?? []) {
        const reference =
          token.kind === 'Reference' ? token.canonicalReference?.toString() : undefined;
        if (reference === undefined || reference.startsWith(`${packageName}!`)) continue;
        const external = TOP_LEVEL_REFERENCE.exec(reference);
        const name =
          external && token.text.includes('$') ? withoutBundlerSuffix(external[2]) : token.text;
        if (IDENTIFIER.test(name)) names.add(name);
      }
    });
  }
  return names;
}

const DEPENDENCY_DEPTH = 8;

const hash = (text) => createHash('sha256').update(text).digest('hex');

// Gives every declaration one printed name: its export name if it is exported, otherwise a
// name unique in the package, with `_2`, `_3` for names that clash.
//
// Non-exported declarations with the same name are ordered by a key that does not depend on
// assigned names: their text with source names, then their text with the full names of types
// from elsewhere, then the same for what they refer to, a few levels deep. Declarations that print
// identically once what they refer to has its final name are one declaration copied into two
// files and share one name; merges are only ever added, so the rounds end.
function nameDeclarations(models, paths, packageName, problems) {
  const exportedByModel = new Map();
  const exportedNames = new Map();
  const taken = externalNames(models, packageName);
  for (const model of models) {
    const info = paths.get(model.subpath);
    for (const name of info.exportNames) taken.add(name);
    const exported = matchExports(model, info, problems);
    exportedByModel.set(model, exported);
    for (const [item, group] of exported) {
      const key = declarationKey(item);
      if (!exportedNames.has(key)) exportedNames.set(key, group.referenceName);
    }
  }

  const locals = new Map();
  for (const model of models) {
    const exported = exportedByModel.get(model);
    const own = new Map();
    for (const item of model.items) {
      if (exported.has(item)) continue;
      const key = declarationKey(item);
      if (exportedNames.has(key) || locals.has(key)) continue;
      own.set(key, [...(own.get(key) ?? []), item]);
    }
    for (const [key, items] of own) locals.set(key, { key, model, items });
  }

  const sourceName = (item) => withoutBundlerSuffix(declaredName(item));
  // A type from elsewhere whose name this package also exports is printed with its package, so
  // the two read differently. A name the package forwards counts unless the forward names the
  // same declaration, which shows as the same declaring package.
  // A namespace forward exports a module object, never the same declaration as a type, so its
  // name always counts.
  const ownNames = new Set([
    ...[...exportedByModel.values()].flatMap((exported) =>
      [...exported.values()].flatMap((group) => group.names),
    ),
    ...[...paths.values()].flatMap((info) => info.namespaceForwards.map((f) => f.exportName)),
  ]);
  const forwardedFrom = new Map();
  for (const info of paths.values()) {
    for (const [name, from] of info.forwardedFrom) {
      forwardedFrom.set(name, new Set([...(forwardedFrom.get(name) ?? []), from]));
    }
  }
  // For an import("…") type the build wrote with no reference, the package is the specifier's.
  const qualifyImport = (name, specifier) => {
    const module = packageOfSpecifier(specifier);
    return clashes(name, module) ? moduleUsersImport(module) : undefined;
  };
  const clashes = (name, module) =>
    ownNames.has(name) ||
    (forwardedFrom.has(name) &&
      [...forwardedFrom.get(name)].some(
        (from) => from !== undefined && sameModule(from) !== sameModule(module),
      ));
  // The module is the one API Extractor's reference names, the package that declares the type,
  // whatever the build wrote, so one type is always spelled one way. A global is `globalThis.X`.
  const qualified = (reference, text, { afterDot, afterImport }) => {
    if ((afterDot && !afterImport) || reference.startsWith(`${packageName}!`)) return undefined;
    const external = TOP_LEVEL_REFERENCE.exec(reference);
    const name = external && text.includes('$') ? withoutBundlerSuffix(external[2]) : text;
    const module = moduleOf(reference);
    if (!clashes(name, module)) return undefined;
    if (/^![A-Za-z0-9_$]+:[a-z]+$/.test(reference)) return `globalThis.${name}`;
    return module === undefined ? undefined : `import("${moduleUsersImport(module)}").${name}`;
  };
  const nameOf = (model, names) => (reference, text, position) => {
    const item = model.byReference.get(reference);
    if (item === undefined) return qualified(reference, text, position);
    const group = exportedByModel.get(model).get(item);
    if (group) return group.referenceName;
    const key = declarationKey(item);
    return exportedNames.get(key) ?? (names ? names.get(key) : sourceName(item));
  };
  // To break ties in the order and to decide merges, a type from elsewhere prints as its canonical
  // reference, which names its package, so declarations that import different types of one name
  // stay apart.
  const fullName = (reference) =>
    reference.startsWith(`${packageName}!`)
      ? undefined
      : `External_${Buffer.from(reference).toString('hex')}`;
  const contentOf = (local, names, compare = false) => {
    const lines = new LineSet();
    const named = nameOf(local.model, names);
    for (const item of local.items) {
      emitItem(item, {
        prefix: '',
        context: '',
        ownName: sourceName(local.items[0]),
        nameOf: compare
          ? (reference, text, position) => fullName(reference) ?? named(reference, text, position)
          : named,
        origin: local.key,
        lines,
        keepImportModules: true,
      });
    }
    return lines.sorted().join('\n');
  };

  for (const local of locals.values()) {
    local.source = contentOf(local, undefined);
    local.identity = contentOf(local, undefined, true);
    local.references = [];
    forEachItem(local.items, (item) => {
      for (const token of item.excerpt?.spannedTokens ?? []) {
        const reference =
          token.kind === 'Reference' ? token.canonicalReference?.toString() : undefined;
        const target = reference && local.model.byReference.get(reference);
        if (target && locals.has(declarationKey(target)))
          local.references.push(declarationKey(target));
      }
    });
  }
  let keys = new Map([...locals.values()].map((local) => [local.key, hash(local.source)]));
  for (let depth = 1; depth < DEPENDENCY_DEPTH; depth++) {
    const previous = keys;
    keys = new Map(
      [...locals.values()].map((local) => [
        local.key,
        hash([local.source, ...local.references.map((key) => previous.get(key))].join('\0')),
      ]),
    );
  }

  const byBase = new Map();
  for (const local of locals.values()) {
    const base = sourceName(local.items[0]);
    byBase.set(base, [...(byBase.get(base) ?? []), local]);
  }
  const ordered = [...byBase.keys()].sort(compareCodeUnits).map((base) => ({
    base,
    group: byBase
      .get(base)
      .sort(
        (a, b) =>
          compareCodeUnits(a.source, b.source) ||
          compareCodeUnits(a.identity, b.identity) ||
          compareCodeUnits(keys.get(a.key), keys.get(b.key)),
      ),
  }));

  const representative = new Map();
  const find = (key) => {
    let current = key;
    while (representative.has(current)) current = representative.get(current);
    return current;
  };
  let localNames;
  for (;;) {
    localNames = new Map();
    const used = new Set(taken);
    for (const { base, group } of ordered) {
      let suffix = 1;
      for (const local of group) {
        const root = find(local.key);
        if (root !== local.key) {
          localNames.set(local.key, localNames.get(root));
          continue;
        }
        let name = suffix === 1 ? base : `${base}_${suffix}`;
        while (used.has(name)) name = `${base}_${++suffix}`;
        suffix++;
        used.add(name);
        localNames.set(local.key, name);
      }
    }
    let merged = false;
    for (const { group } of ordered) {
      const seen = new Map();
      for (const local of group) {
        const content = contentOf(local, localNames, true);
        const root = find(local.key);
        const earlier = seen.get(content);
        if (earlier !== undefined && earlier !== root) {
          representative.set(root, earlier);
          merged = true;
        } else if (earlier === undefined) {
          seen.set(content, root);
        }
      }
    }
    if (!merged) break;
  }
  for (const local of locals.values()) {
    const root = find(local.key);
    local.sameAs = root === local.key ? undefined : locals.get(root);
  }

  return { locals, localNames, qualifyImport, nameOf: (model) => nameOf(model, localNames) };
}

export function portabilityProblems(lines, root) {
  const problems = [];
  for (const line of lines) {
    if (line.includes(root) || /import\("(\.{1,2}\/|\/|[A-Za-z]:)/.test(line)) {
      problems.push(`line names a local path: ${line}`);
    }
    const outsideStrings = line.replace(
      /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g,
      '""',
    );
    if (/[A-Za-z0-9_]\$\d+\b/.test(outsideStrings)) {
      problems.push(`line has a name the bundler renamed: ${line}`);
    }
  }
  return problems;
}

function repositoryRoot(from) {
  let folder = from;
  while (!existsSync(join(folder, 'pnpm-workspace.yaml')) && dirname(folder) !== folder) {
    folder = dirname(folder);
  }
  return folder;
}

function augmentationMemberWords(member) {
  const words = [];
  if (member.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ReadonlyKeyword)) {
    words.push('readonly');
  }
  if (ts.isPropertySignature(member) || ts.isMethodSignature(member)) {
    words.push(member.questionToken ? 'optional' : 'required');
  }
  if (ts.isPropertySignature(member)) words.push('property');
  else if (ts.isMethodSignature(member)) words.push('method');
  else if (ts.isCallSignatureDeclaration(member)) words.push('call signature');
  else if (ts.isConstructSignatureDeclaration(member)) words.push('construct signature');
  else if (ts.isIndexSignatureDeclaration(member)) words.push('index signature');
  else words.push(ts.SyntaxKind[member.kind]);
  return words.join(' ');
}

// Prints the name of a type an augmentation refers to, as the other lines print it.
function augmentationNames({ checker, isOwn, model, info, packageGroups, localNames }) {
  return (identifier) => {
    const symbol = checker.getSymbolAtLocation(identifier);
    if (symbol === undefined) return undefined;
    const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
    if (target.flags & ts.SymbolFlags.TypeParameter) return undefined;
    const declarations = target.declarations ?? [];
    if (!declarations.some(isOwn)) return withoutBundlerSuffix(target.name);
    const group = info.groups.get(target) ?? packageGroups.get(target);
    if (group) return group.referenceName;
    const declared = new Set(
      declarations.map((declaration) => ts.getNameOfDeclaration(declaration)?.getText()),
    );
    const keys = new Set(
      model.items.filter((item) => declared.has(declaredName(item))).map(declarationKey),
    );
    const name = keys.size === 1 ? localNames.get([...keys][0]) : undefined;
    if (name === undefined) {
      throw new ApiListError(
        `refers to ${withoutBundlerSuffix(target.name)}, a type of this package that no line lists`,
      );
    }
    return name;
  };
}

function augmentationLines(augmentation, rename) {
  const heritage = augmentation.heritage
    .map((clause) => oneLine(renderNode(clause, augmentation.file, { rename })))
    .join(' ');
  const lines = [
    { line: heritage ? `${augmentation.head} ${heritage}` : augmentation.head, deprecated: false },
  ];
  for (const member of augmentation.members) {
    const text = oneLine(renderNode(member, augmentation.file, { rename }))
      .replace(/;$/, '')
      .replace(MEMBER_MODIFIERS, '');
    lines.push({
      line: `${augmentation.head}, ${augmentationMemberWords(member)} ${text}`,
      deprecated: ts.getJSDocDeprecatedTag(member) !== undefined,
    });
  }
  return lines;
}

export function flattenPackage(packageDir, entryPoints) {
  const where = relative(process.cwd(), packageDir);
  const declarations = readExports(packageDir, entryPoints);
  const problems = [...declarations.paths].flatMap(([subpath, info]) =>
    info.problems.map((problem) => `${subpath}: ${problem}`),
  );
  if (problems.length > 0) throw new ApiListError(`${where}:\n  ${problems.join('\n  ')}`);

  let sorted;
  try {
    sorted = collectLines(loadModels(entryPoints), declarations);
  } catch (error) {
    if (!(error instanceof ApiListError)) throw error;
    throw new ApiListError(`${where}: ${error.message}`);
  }
  const portability = portabilityProblems(sorted, repositoryRoot(packageDir));
  if (portability.length > 0) throw new ApiListError(`${where}:\n  ${portability.join('\n  ')}`);
  return sorted;
}

function collectLines(models, { checker, paths, isOwn, containers, memberKeysOf }) {
  const problems = [];
  const packageName = models[0]?.packageName;
  const { locals, localNames, qualifyImport, nameOf } = nameDeclarations(
    models,
    paths,
    packageName,
    problems,
  );
  const lines = new LineSet();
  const covered = new Set();
  const cover = (subpath, name) => covered.add(`${subpath}\0${name}`);

  for (const local of locals.values()) {
    if (local.sameAs) continue;
    for (const item of local.items) {
      emitItem(item, {
        prefix: '(not exported) ',
        context: '',
        ownName: localNames.get(local.key),
        nameOf: nameOf(local.model),
        origin: local.key,
        lines,
        qualify: qualifyImport,
      });
    }
  }

  for (const local of locals.values()) {
    const symbols = [...(containers.get(local.key) ?? [])];
    const missing = memberProblems(
      local.items,
      symbols,
      localNames.get(local.key),
      memberKeysOf,
      local.items[0].fileUrlPath,
    );
    problems.push(...missing.map((problem) => `(not exported) ${problem}`));
  }

  const packageGroups = new Map();
  for (const model of models) {
    for (const group of paths.get(model.subpath).groups.values()) {
      if (!packageGroups.has(group.symbol)) packageGroups.set(group.symbol, group);
    }
  }

  for (const model of models) {
    const info = paths.get(model.subpath);
    const pathPrefix = `${model.subpath}: `;
    for (const group of info.groups.values()) {
      for (const name of group.names) {
        for (const item of group.items) {
          const isDefault = name === 'default';
          const typeOnly = group.typeOnly.get(name) && VALUE_KINDS.has(item.kind);
          emitItem(item, {
            prefix: isDefault
              ? `${pathPrefix}export ${typeOnly ? 'type ' : ''}default = `
              : pathPrefix,
            marker: typeOnly && !isDefault ? 'export type ' : '',
            context: '',
            ownName: isDefault ? withoutBundlerSuffix(declaredName(item)) : name,
            nameOf: nameOf(model),
            origin: `${model.subpath} ${name}`,
            lines,
            qualify: qualifyImport,
          });
          cover(model.subpath, name);
        }
      }
      const missing = memberProblems(
        group.items,
        [group.symbol],
        group.referenceName,
        memberKeysOf,
      );
      problems.push(...missing.map((problem) => `${model.subpath}: ${problem}`));
    }
    for (const { specifier, typeOnly } of info.starForwards) {
      lines.add(
        `${pathPrefix}everything from ${specifier}${typeOnly ? ', as types' : ''}`,
        `${model.subpath} * ${specifier}`,
      );
    }
    for (const name of info.starCovered) cover(model.subpath, name);
    for (const forward of info.namespaceForwards) {
      lines.add(
        `${pathPrefix}export ${forward.typeOnly ? 'type ' : ''}${forward.exportName} = everything from ${forward.from}`,
        `${model.subpath} namespace ${forward.exportName}`,
      );
      cover(model.subpath, forward.exportName);
    }
    for (const forward of info.namedForwards) {
      const original =
        forward.originalName !== forward.exportName ? ` = ${forward.originalName}` : '';
      lines.add(
        `${pathPrefix}export ${forward.typeOnly ? 'type ' : ''}${forward.exportName}${original} from ${forward.from}`,
        `${model.subpath} forward ${forward.exportName}`,
      );
      cover(model.subpath, forward.exportName);
    }
    const rename = augmentationNames({ checker, isOwn, model, info, packageGroups, localNames });
    for (const augmentation of info.augmentations) {
      let augmentationLinesOfPath;
      try {
        augmentationLinesOfPath = augmentationLines(augmentation, rename);
      } catch (error) {
        if (!(error instanceof ApiListError)) throw error;
        problems.push(`${model.subpath}: ${augmentation.head}: ${error.message}`);
        continue;
      }
      for (const { line, deprecated } of augmentationLinesOfPath) {
        const origin = `${model.subpath} augmentation ${line}`;
        lines.add(`${pathPrefix}${line}`, origin);
        if (deprecated) lines.add(`${pathPrefix}deprecated: ${line}`, origin);
      }
    }
    for (const name of info.exportNames) {
      if (!covered.has(`${model.subpath}\0${name}`)) {
        problems.push(`${model.subpath}: export ${name} has no line`);
      }
    }
  }
  if (problems.length > 0) throw new ApiListError(`\n  ${problems.join('\n  ')}`);
  return lines.sorted();
}
