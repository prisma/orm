// The values an input set has gained since the last release, which ADR 341 allows. Each is found in
// the declarations of both sides, and written into the release's, so that a comparison with the
// release can be made again as if the release had the value (compat.mjs says when that counts).
//
// Only a set written as a union of string or number literals is read: on a type alias, on a
// property of a class, an interface or an object type, or on a property of one member of a union,
// which value-sets.json names as `Type.kind.property`. Anything else gains nothing here, so its
// further values are reported as breaks.

import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { nameText } from './compat-declarations.mjs';

const setKey = ({ package: owner, type }) => `${owner}\0${type}`;

// The entries of value-sets.json that say `input` both at the last release's tag and now, and
// every other set the two lists name, with whether the last release has it. A set that one of the
// lists names twice, or with two statuses, is no input.
export function splitValueSets(atTag, now) {
  const statuses = (entries) => {
    const found = new Map();
    for (const entry of entries) {
      found.set(setKey(entry), found.has(setKey(entry)) ? 'twice' : entry.status);
    }
    return found;
  };
  const before = statuses(atTag);
  const after = statuses(now);
  const inputs = [];
  const others = [];
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const [owner, type] = key.split('\0');
    const isInput = before.get(key) === 'input' && after.get(key) === 'input';
    if (isInput) inputs.push({ package: owner, type });
    else others.push({ package: owner, type, released: before.has(key) });
  }
  return { inputs, others };
}

const unwrap = (node) => (ts.isParenthesizedTypeNode(node) ? unwrap(node.type) : node);

const membersOfUnion = (node) => {
  const inner = unwrap(node);
  return ts.isUnionTypeNode(inner) ? inner.types.flatMap(membersOfUnion) : [inner];
};

// A string or number literal as JSON, which tells '1' from 1.
function literalOf(node) {
  if (!ts.isLiteralTypeNode(node)) return undefined;
  const { literal } = node;
  if (ts.isStringLiteral(literal) || ts.isNoSubstitutionTemplateLiteral(literal)) {
    return JSON.stringify(literal.text);
  }
  if (ts.isNumericLiteral(literal)) return JSON.stringify(Number(literal.text));
  return ts.isPrefixUnaryExpression(literal) &&
    literal.operator === ts.SyntaxKind.MinusToken &&
    ts.isNumericLiteral(literal.operand)
    ? JSON.stringify(-Number(literal.operand.text))
    : undefined;
}

const isNothing = (node) =>
  node.kind === ts.SyntaxKind.UndefinedKeyword ||
  (ts.isLiteralTypeNode(node) && node.literal.kind === ts.SyntaxKind.NullKeyword);

const objectTypeMembers = (type) => {
  const object = unwrap(type);
  const parts = ts.isIntersectionTypeNode(object) ? object.types.map(unwrap) : [object];
  return parts.filter(ts.isTypeLiteralNode).flatMap((part) => [...part.members]);
};

const propertyTypes = (members, name) =>
  members
    .filter((member) => ts.isPropertySignature(member) || ts.isPropertyDeclaration(member))
    .filter((member) => member.type && nameText(member.name) === name)
    .map((member) => member.type);

// A bundler writes a second type of one name as `Name$1`, and api.txt and the lists say `Name`.
const isNamed = (node, name) => node.name?.text.replace(/\$\d+$/, '') === name;

export function declarationsNamed(sources, name) {
  const declarations = [];
  for (const source of sources) {
    const visit = (node) => {
      if (
        (ts.isTypeAliasDeclaration(node) ||
          ts.isInterfaceDeclaration(node) ||
          ts.isClassDeclaration(node)) &&
        isNamed(node, name)
      ) {
        declarations.push(node);
      }
      if (ts.isSourceFile(node) || ts.isModuleDeclaration(node) || ts.isModuleBlock(node)) {
        ts.forEachChild(node, visit);
      }
    };
    visit(source);
  }
  return declarations;
}

// The type nodes a set's name can mean in a package's declaration files: `Type`, `Type.property`,
// or `Type.kind.property`.
function typeNodesOfSet(sources, type) {
  const [name, ...path] = type.split('.');
  const declarations = declarationsNamed(sources, name);
  if (declarations.length !== 1) return [];
  const [declaration] = declarations;
  const alias = ts.isTypeAliasDeclaration(declaration) ? declaration.type : undefined;
  if (path.length === 0) return alias ? [alias] : [];
  if (path.length === 1) {
    return propertyTypes(alias ? objectTypeMembers(alias) : [...declaration.members], path[0]);
  }
  if (path.length > 2 || alias === undefined) return [];
  const [kind, property] = path;
  return membersOfUnion(alias)
    .map(objectTypeMembers)
    .filter((members) =>
      members.some(
        (member) =>
          ts.isPropertySignature(member) &&
          member.type &&
          membersOfUnion(member.type).some((each) => literalOf(each) === JSON.stringify(kind)),
      ),
    )
    .flatMap((members) => propertyTypes(members, property));
}

// The values of a set, where its one node is a union of literals, with null and undefined aside.
function valuesOf(sources, type) {
  const nodes = typeNodesOfSet(sources, type);
  if (nodes.length !== 1) return undefined;
  const members = membersOfUnion(nodes[0]).filter((member) => !isNothing(member));
  const values = members.map(literalOf);
  return values.length < 2 || values.includes(undefined)
    ? undefined
    : { node: nodes[0], values: new Set(values) };
}

const readSources = (files) =>
  files.map((file) =>
    ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true),
  );

// What each input set of one package has gained: `{ package, type, before, added }`, where `type` is
// the set's name in value-sets.json, such as `Settlement.commit.outcome`, with the
// place in each copy of the release where the values are written in. A set that lost a value has
// gained nothing, because a renamed value is a break. `releaseCopies` and `current` are the declaration
// files of each copy of the release and of the build.
export function furtherValuesOf({ owner, inputs, releaseCopies, current }) {
  const own = inputs.filter((each) => each.package === owner);
  if (own.length === 0) return [];
  const currentSources = readSources(current);
  const releaseSources = releaseCopies.map(readSources);
  const grown = [];
  for (const { type } of own) {
    const now = valuesOf(currentSources, type);
    const before = releaseSources.map((sources) => valuesOf(sources, type));
    if (!now || before.length === 0 || before.includes(undefined)) continue;
    const added = [...now.values].filter((value) => !before[0].values.has(value));
    const kept = before.every(
      ({ values }) =>
        values.size === before[0].values.size &&
        [...values].every((value) => now.values.has(value)),
    );
    if (added.length === 0 || !kept) continue;
    grown.push({
      package: owner,
      type,
      before: [...before[0].values],
      added,
      places: before.map(({ node }) => ({ file: node.getSourceFile().fileName, at: node.end })),
    });
  }
  return grown;
}

export function withFurtherValues(fileName, text, grown) {
  const places = grown.flatMap(({ added, places: all }) =>
    all.filter(({ file }) => file === fileName).map(({ at }) => ({ at, added })),
  );
  // From last to first, so that writing one doesn't move the next.
  return places
    .sort((a, b) => b.at - a.at)
    .reduce(
      (written, { at, added }) =>
        `${written.slice(0, at)} | ${added.join(' | ')}${written.slice(at)}`,
      text,
    );
}
