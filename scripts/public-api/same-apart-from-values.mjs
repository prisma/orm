// Whether two copies of one declaration are the same type, apart from further values of input sets.
// One copy is the last release's, and the other the same release with the values written in
// (further-values.mjs). They come from one text, so every difference between them is an effect of
// the values. A union that holds a whole set may hold its further values too. Any other effect
// counts as a difference: a key of a mapped type such as `Record<Set, …>`, the branch a conditional
// type takes, a template literal made from the set, or another union the set is a part of.
//
// It walks both types side by side, so it needs no opinion about which difference is harmless. What
// it cannot follow, or cannot finish, counts as a difference.

import { relative } from 'node:path';
import ts from 'typescript';
import { packageOf } from './read-exports.mjs';

const MOST_PAIRS = 400_000;

const isLiteral = (type) =>
  (type.flags & (ts.TypeFlags.StringLiteral | ts.TypeFlags.NumberLiteral)) !== 0 &&
  !(type.flags & ts.TypeFlags.EnumLiteral);
const literalKey = (type) => JSON.stringify(type.value);
const isUnit = (type) => (type.flags & ts.TypeFlags.Unit) !== 0;
const isNothing = (type) => (type.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined)) !== 0;
const isReference = (type) =>
  (type.flags & ts.TypeFlags.Object) !== 0 && (type.objectFlags & ts.ObjectFlags.Reference) !== 0;

const isInLibrary = (symbol) =>
  (symbol.declarations ?? []).some((declaration) => declaration.getSourceFile().hasNoDefaultLib) &&
  (symbol.flags & ts.SymbolFlags.Interface) !== 0;

class Different extends Error {}

const different = (why) => {
  throw new Different(why);
};

const childIndexes = new WeakMap();

function pairEach(pair, ones, others, use) {
  for (const [index, type] of ones.entries()) pair(type, others[index], use);
}

// Where a declaration stands in its package: its file, and its position among its siblings at each
// level. Writing a value into a union changes neither for any other declaration.
function placeOf(declaration, known) {
  const held = known.get(declaration);
  if (held !== undefined) return held;
  const steps = [];
  let node = declaration;
  for (; node.parent; node = node.parent) {
    const { parent } = node;
    if (!childIndexes.has(parent)) {
      const indexes = new Map();
      ts.forEachChild(parent, (child) => {
        indexes.set(child, indexes.size);
      });
      childIndexes.set(parent, indexes);
    }
    steps.push(childIndexes.get(parent).get(node));
  }
  const { fileName } = node;
  const owner = packageOf(fileName);
  const place = `${owner?.name}/${owner ? relative(owner.root, fileName) : fileName}:${steps.reverse().join('.')}`;
  known.set(declaration, place);
  return place;
}

// Compares pairs of types of one program. `grown` is what furtherValuesOf() gives. The result names
// the sets whose values were met, or says why the types differ.
export function createValueComparison(
  checker,
  grown,
  { deadline = Number.POSITIVE_INFINITY } = {},
) {
  const places = new Map();
  const proven = new Map();
  const sets = grown.map((each) => ({
    set: each,
    before: [...each.before].sort().join('\0'),
    added: new Set(each.added),
  }));

  const placesOf = (symbol) =>
    (symbol?.declarations ?? []).map((declaration) => placeOf(declaration, places)).join(' ');
  const typeOf = (symbol) => checker.getTypeOfSymbol(symbol);
  const written = (node) => (node ? checker.getTypeFromTypeNode(node) : undefined);

  const shape = (type) =>
    [
      type.flags,
      isLiteral(type) ? literalKey(type) : '',
      type.intrinsicName ?? '',
      placesOf(type.symbol),
      placesOf(type.aliasSymbol),
    ].join('\0');

  function compareUnions(one, other, pair, met) {
    const literals = (union) => union.types.filter(isLiteral).map(literalKey);
    const before = new Set(literals(other));
    const extra = literals(one).filter((value) => !before.has(value));
    if (extra.length > 0) {
      const held = [...before].sort().join('\0');
      const from = sets.filter(
        ({ before: values, added }) =>
          values === held && added.size === extra.length && extra.every((each) => added.has(each)),
      );
      if (from.length === 0) different('a union that is not the set itself gains a value');
      if (other.types.some((each) => isUnit(each) && !isLiteral(each) && !isNothing(each))) {
        different('a union that holds more values than the set gains a value');
      }
      for (const { set } of from) met.add(set);
    }
    const rest = (union, without) => {
      const groups = new Map();
      for (const type of union.types) {
        if (isLiteral(type) && without.includes(literalKey(type))) continue;
        const key = shape(type);
        groups.set(key, [...(groups.get(key) ?? []), type]);
      }
      return groups;
    };
    const ones = rest(one, extra);
    const others = rest(other, []);
    if (ones.size !== others.size) different('a union has other members');
    for (const [key, types] of ones) {
      const matching = others.get(key);
      if (matching?.length !== types.length) different('a union has other members');
      pairEach(pair, types, matching);
    }
    return extra.length > 0;
  }

  function compareParameters(one, other, pair) {
    const ones = one ?? [];
    const others = other ?? [];
    if (ones.length !== others.length) different('a signature has other type parameters');
    pairEach(pair, ones, others);
  }

  function compareSignatures(one, other, pair) {
    if (one.length !== other.length) different('a type has other signatures');
    one.forEach((signature, index) => {
      const match = other[index];
      compareParameters(signature.typeParameters, match.typeParameters, pair);
      const parameters = signature.getParameters();
      const matching = match.getParameters();
      if (
        parameters.length !== matching.length ||
        signature.minArgumentCount !== match.minArgumentCount ||
        signature.flags !== match.flags
      ) {
        different('a signature has other parameters');
      }
      pairEach(pair, parameters.map(typeOf), matching.map(typeOf));
      if (signature.thisParameter || match.thisParameter) {
        if (!signature.thisParameter || !match.thisParameter)
          different('a signature has another this');
        pair(typeOf(signature.thisParameter), typeOf(match.thisParameter));
      }
      pair(signature.getReturnType(), match.getReturnType());
      const predicate = checker.getTypePredicateOfSignature(signature);
      const matched = checker.getTypePredicateOfSignature(match);
      if (
        predicate?.kind !== matched?.kind ||
        predicate?.parameterIndex !== matched?.parameterIndex
      ) {
        different('a signature has another type predicate');
      }
      if (predicate?.type) pair(predicate.type, matched.type);
    });
  }

  function compareMembers(one, other, pair) {
    const properties = checker.getPropertiesOfType(one);
    const matching = new Map(
      checker.getPropertiesOfType(other).map((property) => [property.escapedName, property]),
    );
    if (properties.length !== matching.size) different('a type has other properties');
    for (const property of properties) {
      const match = matching.get(property.escapedName);
      if (
        match === undefined ||
        (property.flags & ts.SymbolFlags.Optional) !== (match.flags & ts.SymbolFlags.Optional)
      ) {
        different(`a type has another property ${property.name}`);
      }
      pair(typeOf(property), typeOf(match));
    }
    const indexes = checker.getIndexInfosOfType(one);
    const others = checker.getIndexInfosOfType(other);
    if (indexes.length !== others.length) different('a type has other index signatures');
    indexes.forEach((info, index) => {
      pair(info.keyType, others[index].keyType);
      pair(info.type, others[index].type);
    });
    compareSignatures(one.getCallSignatures(), other.getCallSignatures(), pair);
    compareSignatures(one.getConstructSignatures(), other.getConstructSignatures(), pair);
  }

  // Adds to `pair` what the two types are made of. True when the pair itself is a union that gains
  // a value.
  function compare(one, other, pair, met) {
    if (one.intrinsicName === 'error' || other.intrinsicName === 'error') {
      different('TypeScript could not read a type');
    }
    if (one.isUnion() && other.isUnion()) return compareUnions(one, other, pair, met);
    if (one.flags !== other.flags) different('a type is of another kind');
    const { flags } = one;
    if (isLiteral(one)) {
      if (literalKey(one) !== literalKey(other)) different('a value is another one');
      return false;
    }
    if (flags & ts.TypeFlags.TypeParameter) {
      if (
        placesOf(one.symbol) !== placesOf(other.symbol) ||
        Boolean(one.isThisType) !== Boolean(other.isThisType)
      ) {
        different('a type parameter is another one');
      }
      const constraint = checker.getBaseConstraintOfType(one);
      const matching = checker.getBaseConstraintOfType(other);
      if (!constraint !== !matching) different('a type parameter has another constraint');
      if (constraint) pair(constraint, matching);
      const standard = checker.getDefaultFromTypeParameter(one);
      const matched = checker.getDefaultFromTypeParameter(other);
      if (!standard !== !matched) different('a type parameter has another default');
      if (standard) pair(standard, matched);
      return false;
    }
    if (one.isIntersection()) {
      if (one.types.length !== other.types.length) different('an intersection has other members');
      pairEach(pair, one.types, other.types);
      compareMembers(one, other, pair);
      return false;
    }
    if (flags & ts.TypeFlags.Index) {
      pair(one.type, other.type);
      return false;
    }
    if (flags & ts.TypeFlags.IndexedAccess) {
      pair(one.objectType, other.objectType);
      pair(one.indexType, other.indexType, 'an index');
      return false;
    }
    if (flags & ts.TypeFlags.Conditional) {
      const { node } = one.root;
      if (placeOf(node, places) !== placeOf(other.root.node, places)) {
        different('a conditional type is another one');
      }
      pair(one.checkType, other.checkType, 'a condition');
      pair(one.extendsType, other.extendsType, 'a condition');
      pair(written(node.trueType), written(other.root.node.trueType));
      pair(written(node.falseType), written(other.root.node.falseType));
      compareParameters(one.aliasTypeArguments, other.aliasTypeArguments, pair);
      return false;
    }
    if (flags & ts.TypeFlags.TemplateLiteral) {
      if (one.texts.join('\0') !== other.texts.join('\0')) different('a template is another one');
      pairEach(pair, one.types, other.types, 'a template');
      return false;
    }
    if (flags & ts.TypeFlags.StringMapping) {
      if (one.symbol !== other.symbol) different('a string mapping is another one');
      pair(one.type, other.type, 'a string mapping');
      return false;
    }
    if (flags & ts.TypeFlags.Substitution) {
      pair(one.baseType, other.baseType);
      pair(one.constraint, other.constraint, 'a condition');
      return false;
    }
    if (flags & ts.TypeFlags.Object) {
      if (placesOf(one.symbol) !== placesOf(other.symbol)) different('a type is another one');
      if (isReference(one) !== isReference(other)) different('a type is another one');
      if (checker.isTupleType(one)) {
        const { elementFlags, readonly } = one.target;
        if (
          elementFlags.join() !== other.target.elementFlags.join() ||
          readonly !== other.target.readonly
        ) {
          different('a tuple has other elements');
        }
        pairEach(pair, checker.getTypeArguments(one), checker.getTypeArguments(other));
        return false;
      }
      if (one.objectFlags & ts.ObjectFlags.Mapped) {
        const { declaration } = one;
        if (placeOf(declaration, places) !== placeOf(other.declaration, places)) {
          different('a mapped type is another one');
        }
        for (const part of [
          (node) => node.typeParameter.constraint,
          (node) => node.type,
          (node) => node.nameType,
        ]) {
          const type = written(part(declaration));
          if (type) pair(type, written(part(other.declaration)), 'a mapped type');
        }
      }
      compareParameters(one.aliasTypeArguments, other.aliasTypeArguments, pair);
      if (isReference(one)) {
        const ones = checker.getTypeArguments(one);
        const others = checker.getTypeArguments(other);
        if (ones.length !== others.length) different('a type has other type arguments');
        pairEach(pair, ones, others);
        if (one !== one.target) {
          // An interface of TypeScript's own library, such as Promise or Map, holds its arguments as
          // they are. Followed further, an array of pairs of an array never ends.
          if (one.target === other.target && isInLibrary(one.symbol)) return false;
          pair(one.target, other.target);
          return { expand: () => compareMembers(one, other, pair) };
        }
      }
      compareMembers(one, other, pair);
      return false;
    }
    if (flags & ts.TypeFlags.UniqueESSymbol && one.escapedName !== other.escapedName) {
      different('a symbol is another one');
    }
    if (one.symbol && placesOf(one.symbol) !== placesOf(other.symbol)) {
      different('a type is another one');
    }
    return false;
  }

  // A generic type is compared once as it is declared, and then with its arguments only when one of
  // them reaches a further value: with equal arguments, its members are equal too.
  function walk(one, other) {
    const nodes = new Map();
    const queue = [];
    const met = new Set();
    const reach = (from, left, right, use) => {
      if (left === right) {
        if (left.intrinsicName === 'error') different('TypeScript could not read a type');
        return;
      }
      const key = `${left.id}:${right.id}`;
      let node = nodes.get(key);
      if (!node) {
        if (nodes.size >= MOST_PAIRS) different('the types are too large to compare');
        const known = proven.get(key);
        node = { left, right, known, parents: [], gains: known?.gains, reaches: known?.reaches };
        nodes.set(key, node);
        if (known === undefined) queue.push(node);
        else for (const set of known.met) met.add(set);
      }
      if (from) node.parents.push(from);
      if (use) node.uses = [...(node.uses ?? []), use];
      if (node.reaches && from) spread(from);
    };
    const waiting = [];
    function spread(start) {
      const stack = [start];
      while (stack.length > 0) {
        const node = stack.pop();
        if (node.reaches) continue;
        node.reaches = true;
        if (node.expand) waiting.push(node);
        stack.push(...node.parents);
      }
    }
    reach(undefined, one, other);
    let steps = 0;
    while (queue.length > 0 || waiting.length > 0) {
      if (++steps % 256 === 0 && performance.now() > deadline) different('the time ran out');
      const node = queue.pop();
      if (node === undefined) {
        const reference = waiting.pop();
        const { expand } = reference;
        reference.expand = undefined;
        expand();
        continue;
      }
      const result = compare(
        node.left,
        node.right,
        (left, right, use) => reach(node, left, right, use),
        met,
      );
      if (result === true) {
        node.gains = true;
        spread(node);
      } else if (result?.expand) {
        node.expand = result.expand;
        if (node.reaches) waiting.push(node);
      }
    }
    for (const node of nodes.values()) {
      if (node.gains && node.uses) different(`the set decides ${node.uses[0]}`);
    }
    for (const [key, node] of nodes) {
      if (node.known === undefined) {
        const { gains, reaches } = node;
        proven.set(key, { gains, reaches, met: reaches ? met : new Set() });
      }
    }
    return met;
  }

  return (one, other) => {
    try {
      return { met: walk(one, other) };
    } catch (error) {
      if (error instanceof Different) return { why: error.message };
      throw error;
    }
  };
}
