// Whether two copies of one declaration are the same type, apart from further values of input sets.
// One copy is the last release's, and the other the same release with the values written in
// (further-values.mjs). They come from one text, so every difference between them is an effect of
// the values. A union that holds a whole set may hold its further values too. Any other effect
// counts as a difference: a key of a mapped type such as `Record<Set, …>`, the branch a conditional
// type takes, a template literal made from the set, or another union the set is a part of.
//
// It walks both types side by side. Two types are the same only where a rule here has compared
// everything they are made of. Whatever no rule knows, and whatever TypeScript cannot resolve or the
// walk cannot finish, counts as a difference, so a gap in the walk leaves a break reported.

import { relative } from 'node:path';
import ts from 'typescript';
import { isStackOverflow } from './compat-declarations.mjs';
import { packageOf } from './read-exports.mjs';

const MOST_PAIRS = 400_000;

const isLiteral = (type) =>
  (type.flags & (ts.TypeFlags.StringLiteral | ts.TypeFlags.NumberLiteral)) !== 0 &&
  !(type.flags & ts.TypeFlags.EnumLiteral);
const literalKey = (type) => JSON.stringify(type.value);
// Types that are nothing but their name.
const INTRINSIC =
  ts.TypeFlags.Any |
  ts.TypeFlags.Unknown |
  ts.TypeFlags.String |
  ts.TypeFlags.Number |
  ts.TypeFlags.BigInt |
  ts.TypeFlags.BooleanLiteral |
  ts.TypeFlags.ESSymbol |
  ts.TypeFlags.Void |
  ts.TypeFlags.Undefined |
  ts.TypeFlags.Null |
  ts.TypeFlags.Never |
  ts.TypeFlags.NonPrimitive;
const OBJECTS =
  ts.ObjectFlags.Class |
  ts.ObjectFlags.Interface |
  ts.ObjectFlags.Reference |
  ts.ObjectFlags.Tuple |
  ts.ObjectFlags.Anonymous |
  ts.ObjectFlags.Mapped;
const kindOf = (type) =>
  type.objectFlags & (OBJECTS | ts.ObjectFlags.ReverseMapped | ts.ObjectFlags.EvolvingArray);
const isUnit = (type) => (type.flags & ts.TypeFlags.Unit) !== 0;
const isNothing = (type) => (type.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined)) !== 0;
const bigintKey = ({ value }) => `${value.negative ? '-' : ''}${value.base10Value}`;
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

// What the parameters of a generic type stand for in this use of it, or undefined where that can't be
// read. TypeScript keeps it in a tree of maps.
function argumentsIn(mapper) {
  if (mapper === undefined) return [];
  if (mapper.mapper1) {
    const both = [argumentsIn(mapper.mapper1), argumentsIn(mapper.mapper2)];
    return both.includes(undefined) ? undefined : both.flat();
  }
  if (mapper.source) return mapper.target ? [mapper.target] : undefined;
  if (!mapper.sources || !mapper.targets) return undefined;
  return mapper.targets.map((target) => (typeof target === 'function' ? target() : target));
}

const isGeneric = (type) =>
  type.isUnionOrIntersection()
    ? type.types.some(isGeneric)
    : (type.flags & ts.TypeFlags.Instantiable) !== 0;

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

// Compares pairs of types of one program. `grown` is what furtherValuesOf() gives. The result is
// `{ grownSets }`, the sets whose further values the types hold, or `{ why, where }` they differ.
export function createTypeComparison(checker, grown, { deadline = Number.POSITIVE_INFINITY } = {}) {
  const places = new Map();
  const proven = new Map();
  const sets = grown.map((each) => ({
    set: each,
    before: [...each.before].sort().join('\0'),
    gained: new Set(each.added),
  }));

  // The pair the walk is at, so that a difference can say where it is.
  let current;
  const nameOf = ({ aliasSymbol, symbol }) =>
    [aliasSymbol, symbol].map((each) => each?.name).find((name) => name && !name.startsWith('__'));
  const nearestName = () => {
    const seen = new Set();
    let node = current;
    while (node && !seen.has(node)) {
      const name = nameOf(node.right);
      if (name) return name;
      seen.add(node);
      node = node.parents[0]?.node;
    }
    return undefined;
  };

  const placesOf = (symbol) =>
    (symbol?.declarations ?? []).map((declaration) => placeOf(declaration, places)).join(' ');
  const typeOf = (symbol) => checker.getTypeOfSymbol(symbol);
  const written = (node) => (node ? checker.getTypeFromTypeNode(node) : undefined);

  // A setter can take another type than its getter returns, which getTypeOfSymbol() doesn't give.
  const writesAnotherType = (property) => {
    const of = (test) => property.declarations?.find(test);
    const setter = of(ts.isSetAccessorDeclaration);
    return (
      setter !== undefined &&
      of(ts.isGetAccessorDeclaration)?.type?.getText() !== setter.parameters[0]?.type?.getText()
    );
  };

  // Has TypeScript work out the parts of a type that waits for a type argument, with the arguments
  // it has. It does that when it writes the type as text, and keeps them on the type.
  const resolveParts = (type) => {
    checker.typeToTypeNode(type, undefined, ts.NodeBuilderFlags.InTypeAlias);
    return type;
  };
  // Compares a conditional or mapped type that TypeScript cannot resolve yet, because it depends on a
  // type parameter. Its declaration is compared already. `resolved` compares it with the arguments
  // that are known filled in, which matters only if one of them holds a further value.
  const compareDeferred = (one, other, pair, resolved) => {
    const ones = argumentsIn(one.mapper);
    const others = argumentsIn(other.mapper);
    if (ones === undefined || ones.length !== others?.length) resolved();
    else pairEach(pair.argument, ones, others);
    return { expand: resolved };
  };
  const pairResolved = (pair, one, other, use) => {
    if (!one || !other) different('TypeScript could not work out a part of a type');
    pair(one, other, use);
  };

  const shape = (type) =>
    [
      type.flags,
      isLiteral(type) ? literalKey(type) : '',
      type.intrinsicName ?? '',
      type.flags & ts.TypeFlags.BigIntLiteral ? bigintKey(type) : '',
      placesOf(type.symbol),
      placesOf(type.aliasSymbol),
    ].join('\0');

  function compareUnions(one, other, pair, grownSets) {
    const literals = (union) => union.types.filter(isLiteral).map(literalKey);
    const before = new Set(literals(other));
    const added = literals(one).filter((value) => !before.has(value));
    if (added.length > 0) {
      const held = [...before].sort().join('\0');
      const from = sets.filter(
        ({ before: values, gained }) =>
          values === held &&
          gained.size === added.length &&
          added.every((each) => gained.has(each)),
      );
      if (from.length === 0) different('a union that is not exactly the set gains the value too');
      if (other.types.some((each) => isUnit(each) && !isLiteral(each) && !isNothing(each))) {
        different('a larger union, with values that are not in the set, gains the value too');
      }
      for (const { set } of from) grownSets.add(set);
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
    const ones = rest(one, added);
    const others = rest(other, []);
    if (ones.size !== others.size) different('the members of a union change');
    for (const [key, types] of ones) {
      const matching = others.get(key);
      if (matching?.length !== types.length) different('the members of a union change');
      pairEach(pair, types, matching);
    }
    return added.length > 0;
  }

  function compareTypeParameters(one, other, pair) {
    const ones = one ?? [];
    const others = other ?? [];
    if (ones.length !== others.length) different('the type parameters of a signature change');
    pairEach(pair, ones, others);
  }

  function compareSignatures(one, other, pair) {
    if (one.length !== other.length) different('the signatures of a type change');
    one.forEach((signature, index) => {
      const match = other[index];
      compareTypeParameters(signature.typeParameters, match.typeParameters, pair);
      const parameters = signature.getParameters();
      const matching = match.getParameters();
      if (
        parameters.length !== matching.length ||
        signature.minArgumentCount !== match.minArgumentCount ||
        signature.flags !== match.flags
      ) {
        different('the parameters of a signature change');
      }
      pairEach(pair, parameters.map(typeOf), matching.map(typeOf));
      if (signature.thisParameter || match.thisParameter) {
        if (!signature.thisParameter || !match.thisParameter)
          different('the type of `this` in a signature changes');
        pair(typeOf(signature.thisParameter), typeOf(match.thisParameter));
      }
      pair(signature.getReturnType(), match.getReturnType());
      const predicate = checker.getTypePredicateOfSignature(signature);
      const matched = checker.getTypePredicateOfSignature(match);
      if (
        predicate?.kind !== matched?.kind ||
        predicate?.parameterIndex !== matched?.parameterIndex
      ) {
        different('the type predicate of a signature changes');
      }
      if (predicate?.type) pair(predicate.type, matched.type);
    });
  }

  function compareMembers(one, other, pair) {
    const properties = checker.getPropertiesOfType(one);
    const matching = new Map(
      checker.getPropertiesOfType(other).map((property) => [property.escapedName, property]),
    );
    if (properties.length !== matching.size) different('the properties of a type change');
    for (const property of properties) {
      const match = matching.get(property.escapedName);
      if (
        match === undefined ||
        (property.flags & ts.SymbolFlags.Optional) !== (match.flags & ts.SymbolFlags.Optional)
      ) {
        different(
          `the property ${property.name} appears, disappears or changes between optional and required`,
        );
      }
      if (
        placesOf(property) !== placesOf(match) ||
        ts.getDeclarationModifierFlagsFromSymbol(property) !==
          ts.getDeclarationModifierFlagsFromSymbol(match)
      ) {
        different(
          `the property ${property.name} comes from a different declaration or changes its modifiers`,
        );
      }
      if (writesAnotherType(property))
        different(
          `the getter and the setter of ${property.name} have different types, which the check can't compare`,
        );
      pair(typeOf(property), typeOf(match));
    }
    const indexes = checker.getIndexInfosOfType(one);
    const others = checker.getIndexInfosOfType(other);
    if (indexes.length !== others.length) different('the index signatures of a type change');
    indexes.forEach((info, index) => {
      if (info.isReadonly !== others[index].isReadonly)
        different('an index signature changes between readonly and writable');
      pair(info.keyType, others[index].keyType);
      pair(info.type, others[index].type);
    });
    compareSignatures(one.getCallSignatures(), other.getCallSignatures(), pair);
    compareSignatures(one.getConstructSignatures(), other.getConstructSignatures(), pair);
  }

  // Calls `pair` for each two parts that have to match, and throws Different where the types
  // themselves differ. Returns true for a union that gains a value, and `{ expand }` with what to
  // compare only if an argument holds a further value. A type that no rule here returns for differs.
  function compare(one, other, pair, grownSets) {
    if (one.intrinsicName === 'error' || other.intrinsicName === 'error') {
      different('TypeScript could not read a type');
    }
    if (one.isUnion() && other.isUnion()) return compareUnions(one, other, pair, grownSets);
    if (one.flags !== other.flags) different('a different kind of type results');
    const { flags } = one;
    if (flags & INTRINSIC) {
      if (one.intrinsicName !== other.intrinsicName) different('a different type results');
      return false;
    }
    if (isLiteral(one)) {
      if (literalKey(one) !== literalKey(other)) different('a different value results');
      return false;
    }
    if (flags & ts.TypeFlags.BigIntLiteral) {
      if (bigintKey(one) !== bigintKey(other)) different('a different value results');
      return false;
    }
    if (flags & (ts.TypeFlags.Enum | ts.TypeFlags.EnumLiteral)) {
      if (placesOf(one.symbol) !== placesOf(other.symbol) || one.value !== other.value) {
        different('a different value of an enum results');
      }
      return false;
    }
    if (flags & ts.TypeFlags.TypeParameter) {
      if (
        placesOf(one.symbol) !== placesOf(other.symbol) ||
        Boolean(one.isThisType) !== Boolean(other.isThisType)
      ) {
        different('a different type parameter results');
      }
      const constraint = checker.getBaseConstraintOfType(one);
      const matching = checker.getBaseConstraintOfType(other);
      if (!constraint !== !matching) different('the constraint of a type parameter changes');
      if (constraint) pair(constraint, matching);
      const standard = checker.getDefaultFromTypeParameter(one);
      const matched = checker.getDefaultFromTypeParameter(other);
      if (!standard !== !matched) different('the default of a type parameter changes');
      if (standard) pair(standard, matched);
      return false;
    }
    if (one.isIntersection()) {
      if (one.types.length !== other.types.length)
        different('the members of an intersection change');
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
      pair(one.indexType, other.indexType, 'an index into a type');
      return false;
    }
    if (flags & ts.TypeFlags.Conditional) {
      const { node } = one.root;
      const match = other.root.node;
      if (placeOf(node, places) !== placeOf(match, places)) {
        different('a different conditional type results');
      }
      pair(one.checkType, other.checkType, 'the condition of a conditional type');
      pair(one.extendsType, other.extendsType, 'the condition of a conditional type');
      pair(written(node.trueType), written(match.trueType));
      pair(written(node.falseType), written(match.falseType));
      return compareDeferred(one, other, pair, () => {
        resolveParts(one);
        resolveParts(other);
        pairResolved(pair, one.resolvedTrueType, other.resolvedTrueType);
        pairResolved(pair, one.resolvedFalseType, other.resolvedFalseType);
      });
    }
    if (flags & ts.TypeFlags.TemplateLiteral) {
      if (one.texts.join('\0') !== other.texts.join('\0'))
        different('a different template literal type results');
      pairEach(pair, one.types, other.types, 'a part of a template literal type');
      return false;
    }
    if (flags & ts.TypeFlags.StringMapping) {
      if (one.symbol !== other.symbol)
        different('a different string mapping, such as Uppercase, results');
      pair(one.type, other.type, 'the operand of a string mapping');
      return false;
    }
    if (flags & ts.TypeFlags.Substitution) {
      pair(one.baseType, other.baseType);
      pair(one.constraint, other.constraint, 'the condition of a conditional type');
      return false;
    }
    if (flags & ts.TypeFlags.Object) {
      if (placesOf(one.symbol) !== placesOf(other.symbol)) different('a different type results');
      if (kindOf(one) !== kindOf(other) || (kindOf(one) & ~OBJECTS) !== 0) {
        different('a different type results');
      }
      if (checker.isTupleType(one)) {
        const { elementFlags, readonly } = one.target;
        if (
          elementFlags.join() !== other.target.elementFlags.join() ||
          readonly !== other.target.readonly
        ) {
          different('the elements of a tuple change');
        }
        pairEach(pair, checker.getTypeArguments(one), checker.getTypeArguments(other));
        return false;
      }
      if (one.objectFlags & ts.ObjectFlags.Mapped) return compareMapped(one, other, pair);
      if (isReference(one)) {
        const ones = checker.getTypeArguments(one);
        const others = checker.getTypeArguments(other);
        if (ones.length !== others.length) different('the type arguments of a type change');
        if (one === one.target) pairEach(pair, ones, others);
        else {
          // For an interface of TypeScript's own library, such as Promise or Map, only the arguments
          // are compared. Its members would never end: `entries()` of an array gives an array type
          // that is nested one level deeper each time.
          if (one.target === other.target && isInLibrary(one.symbol)) {
            pairEach(pair, ones, others);
            return false;
          }
          pairEach(pair.argument, ones, others);
          pair(one.target, other.target);
          return { expand: () => compareMembers(one, other, pair) };
        }
      }
      compareMembers(one, other, pair);
      return false;
    }
    if (flags & ts.TypeFlags.UniqueESSymbol) {
      if (!one.symbol || placesOf(one.symbol) !== placesOf(other.symbol)) {
        different('a different symbol results');
      }
      return false;
    }
    return different('the check has no rule for this kind of type');
  }

  // If the keys of a mapped type are known, its members are all there is to compare. If they depend
  // on a type parameter, or are renamed with `as`, its keys, their names and its value type are
  // compared too.
  function compareMapped(one, other, pair) {
    const { declaration } = one;
    const match = other.declaration;
    if (placeOf(declaration, places) !== placeOf(match, places)) {
      different('a different mapped type results');
    }
    compareMembers(one, other, pair);
    const keys = [one, other].map((type) => type.constraintType);
    if (keys.includes(undefined)) different('TypeScript could not work out the keys of a type');
    if (!keys.some(isGeneric) && !declaration.nameType) return false;
    const constraint = (node) => written(node.typeParameter.constraint);
    pairResolved(pair, constraint(declaration), constraint(match), 'the keys of a type');
    pairResolved(pair, written(declaration.type), written(match.type));
    if (declaration.nameType) {
      pairResolved(
        pair,
        written(declaration.nameType),
        written(match.nameType),
        'the keys of a type',
      );
    }
    return compareDeferred(one, other, pair, () => {
      resolveParts(one);
      resolveParts(other);
      pairResolved(pair, one.constraintType, other.constraintType, 'the keys of a type');
      pairResolved(pair, one.templateType, other.templateType);
      if (declaration.nameType)
        pairResolved(pair, one.nameType, other.nameType, 'the keys of a type');
    });
  }

  // A generic type is compared once as it is declared, and then with its arguments only when one of
  // them reaches a further value: with equal arguments, its members are equal too. A type that
  // decides another one, such as a condition, may not reach a further value at all.
  function walk(one, other) {
    current = undefined;
    const nodes = new Map();
    const queue = [];
    const reach = (from, left, right, use, argument = false) => {
      if (left === right) {
        if (left.intrinsicName === 'error') different('TypeScript could not read a type');
        return undefined;
      }
      const key = `${left.id}:${right.id}`;
      let node = nodes.get(key);
      if (!node) {
        if (nodes.size >= MOST_PAIRS) different('the types are too large for the check to compare');
        const known = proven.get(key);
        node = { left, right, known, parents: [], grownSets: new Set(known) };
        nodes.set(key, node);
        if (known === undefined) queue.push(node);
      }
      if (from) node.parents.push({ node: from, argument });
      if (use) node.uses = [...(node.uses ?? []), use];
      if (node.grownSets.size > 0 && from) spread([{ node: from, argument }], node.grownSets);
      return node;
    };
    const toExpand = [];
    // Adds the grown sets that a pair holds to every pair it is a part of.
    function spread(start, grownSets) {
      const held = [...grownSets];
      const stack = [...start];
      while (stack.length > 0) {
        const { node, argument } = stack.pop();
        if (argument && !node.reachesByArgument) {
          node.reachesByArgument = true;
          if (node.expand) toExpand.push(node);
        }
        if (held.every((set) => node.grownSets.has(set))) continue;
        for (const set of held) node.grownSets.add(set);
        stack.push(...node.parents);
      }
    }
    const root = reach(undefined, one, other);
    let steps = 0;
    while (queue.length > 0 || toExpand.length > 0) {
      if (++steps % 256 === 0 && performance.now() > deadline) different('the time ran out');
      const node = queue.pop();
      if (node === undefined) {
        const reference = toExpand.pop();
        const { expand } = reference;
        current = reference;
        reference.expand = undefined;
        expand();
        continue;
      }
      const pair = (left, right, use) => reach(node, left, right, use);
      pair.argument = (left, right) => reach(node, left, right, undefined, true);
      current = node;
      const gained = new Set();
      const result = compare(node.left, node.right, pair, gained);
      if (result === true) spread([{ node, argument: false }], gained);
      else if (result?.expand) {
        node.expand = result.expand;
        if (node.reachesByArgument) toExpand.push(node);
      }
    }
    for (const node of nodes.values()) {
      current = node;
      if (node.grownSets.size > 0 && node.uses)
        different(`the set is used as ${node.uses[0]}, which can change the result`);
    }
    for (const [key, node] of nodes) {
      if (node.known === undefined) proven.set(key, node.grownSets);
    }
    return root?.grownSets ?? new Set();
  }

  // `read` gives the types of both sides, which are compared in pairs. After a stack overflow the
  // checker may be left with half a result, so nothing it says later is trusted.
  let overflowed = false;
  return (read) => {
    current = undefined;
    const grownSets = new Set();
    try {
      if (overflowed) different('TypeScript ran out of stack in an earlier comparison');
      const [ones, others] = read();
      if (ones.length !== others.length) different('a different number of types results');
      for (const [index, one] of ones.entries()) {
        for (const set of walk(one, others[index])) grownSets.add(set);
      }
      return { grownSets };
    } catch (error) {
      if (isStackOverflow(error)) {
        overflowed = true;
        return { why: 'TypeScript ran out of stack' };
      }
      if (error instanceof Different) return { why: error.message, where: nearestName() };
      throw error;
    }
  };
}
