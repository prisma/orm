// Fails when a published package hands users a set of values that user code may handle case by case,
// and the set is neither open nor declared. Open means its type carries a catch-all member, so a
// `never` exhaustiveness check over it cannot compile and a later release may add a value.
// Declared means packages/9-public/value-sets.json lists it with a status and a reason. The
// policy is in docs/Public API Compatibility.md, under "Sets of values". Only Node built-ins.
//
// A set is a type alias, generic or not, whose members are all literals or all objects told apart
// by a `kind` (a declaration with a `kind` property, or an object type written inline), where the
// `kind` is a literal, a union of literals, a finite template, or a template with fixed text such as
// `x-${string}`, written directly or through a type parameter's constraint; a finite template
// member counts as one more value. A member whose `kind` is `FutureCase` makes the set open, and
// so does one whose other property is, when every member has the same `kind`. `NonExhaustive<U>`
// is read as `U | (string & {})`, and `NonExhaustive<U, 'p'>` as `U` with a member whose `p` is
// `FutureCase` and whose other properties are those the members share. Or
// a property of an exported class, interface or object-type alias whose type is written as a union of literals, named
// `Type.property`. A member may name another such alias of the same package, or be the values or
// keys of a constant (`(typeof X)[number]`, `(typeof X)[keyof typeof X]`, `keyof typeof X`). Or a
// union of literals on a property of the members of one `kind` of a union told apart by `kind`,
// named `Type.kind.property`: the values of every member of that kind together, open when one of
// them is `FutureCase`. Or a union of objects whose members do not all have a literal `kind`, read
// by the property that tells them apart and named `Type.property`, with the sets on the members of
// one of its values named `Type.value.property`. Types that are not exported count too, since an exported type that refers
// to one hands its values to users; a numbered name such as `Foo_2` is refused, because the
// bundler may give it another number in the next build.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareCodeUnits } from './api-lines.mjs';

export const DECLARATIONS_FILE = 'packages/9-public/value-sets.json';
export const STATUSES = ['closed', 'input', 'type-parameter'];
const DECLARATION_KEYS = ['package', 'type', 'status', 'reason'];

const LIST_FILE = 'api.txt';
const LINE_PREFIX = /^(?:(\.[^:]*): |\(not exported\) )(?:deprecated: )?/;
const CONST = /^const ([A-Za-z_$][\w$]*): (.*)$/;
const TUPLE_ITEM = /^\(typeof ([A-Za-z_$][\w$]*)\)\[number\]$/;
const OBJECT_VALUE = /^\(typeof ([A-Za-z_$][\w$]*)\)\[keyof typeof \1\]$/;
const OBJECT_KEY = /^keyof typeof ([A-Za-z_$][\w$]*)$/;
const GENERIC_NAME = /^([A-Za-z_$][\w$]*)<.*>$/s;
const KIND_MEMBER = /^(?:readonly )?kind\??: (.*)$/;
const PROPERTY =
  /^(?:abstract )?(?:class|interface) ([A-Za-z_$][\w$]*), (?:(?:readonly|static|protected|public|abstract) )*(?:required|optional) property ([A-Za-z_$][\w$]*)\??: (.*)$/;
const STATIC_MEMBER = /^[^,]*, (?:(?:readonly|protected|public|abstract) )*static /;
const DECLARATION =
  /^(?:abstract )?(?:class|interface) ([A-Za-z_$][\w$]*)(?:<.*?>)?(?: extends (.*?))?(?: implements .*)?$/;
const KIND_PROPERTY =
  /^(?:class|interface) ([A-Za-z_$][\w$]*), (?:readonly )?(?:required|optional) property kind\??: (.*)$/;
const LITERAL = /^(?:'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?|true|false)$/;
const NAME = /^[A-Za-z_$][\w$]*$/;
const FINITE_TEMPLATE = /^\(?`[^`$]*`(?: & \{\s*\})?\)?$/;
const DECLARATION_PARAMS =
  /^(?:abstract )?(?:class|interface) ([A-Za-z_$][\w$]*)<(.*?)>(?: extends .*| implements .*)?$/;
const OPEN_LITERALS = /^\(?(?:string|number|`[^`]*\$\{(?:string|number)\}[^`]*`) & \{\s*\}\)?$/;
const SENTINEL = /^FutureCase$/;
const NON_EXHAUSTIVE = /(?<![\w$.])NonExhaustive</g;
const STRING_CATCH_ALL = /^\(?string & \{\s*\}\)?$/;
const HELPERS = new Set(['NonExhaustive', 'LaterMember']);
const NOT_EXPORTED = '(not exported)';
const NUMBERED = /_\d+$/;

function isTemplateWithText(text) {
  if (!text.startsWith('`') || !text.endsWith('`') || !text.includes('${')) return false;
  return text.slice(1, -1).replace(/\$\{[^}]*\}/g, '') !== '';
}

function splitTopLevel(text, separator) {
  const members = [];
  let depth = 0;
  let quote;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quote) {
      if (char === '\\') i++;
      else if (char === quote) quote = undefined;
    } else if (char === "'" || char === '"' || char === '`') quote = char;
    else if ('<([{'.includes(char)) depth++;
    else if ('>)]}'.includes(char) && text[i - 1] !== '=') depth--;
    else if (char === separator && depth === 0) {
      members.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  members.push(text.slice(start).trim());
  return members.filter((member) => member !== '');
}

// The members of a union, with a parenthesized union among them read as its own members, as
// `NonExhaustive<…>` is read as `(… | catch-all)`.
function splitUnion(text) {
  return splitTopLevel(text, '|').flatMap((member) => {
    const inner = member.slice(1, -1);
    return member.startsWith('(') &&
      member.endsWith(')') &&
      closesAtEnd(member) &&
      splitTopLevel(inner, '|').length > 1
      ? splitUnion(inner)
      : [member];
  });
}

// Whether the bracket that opens `text` is the one that closes it.
function closesAtEnd(text) {
  let depth = 0;
  let quote;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quote) {
      if (char === '\\') i++;
      else if (char === quote) quote = undefined;
    } else if (char === "'" || char === '"' || char === '`') quote = char;
    else if ('<([{'.includes(char)) depth++;
    else if ('>)]}'.includes(char) && text[i - 1] !== '=') {
      depth--;
      if (depth === 0 && i < text.length - 1) return false;
    }
  }
  return true;
}

function aliasOf(declaration) {
  const head = /^type ([A-Za-z_$][\w$]*)/.exec(declaration);
  if (!head) return undefined;
  let rest = declaration.slice(head[0].length);
  if (rest.startsWith('<')) {
    let depth = 0;
    let end = 0;
    for (; end < rest.length; end++) {
      if (rest[end] === '<') depth++;
      else if (rest[end] === '>' && rest[end - 1] !== '=' && --depth === 0) break;
    }
    rest = rest.slice(end + 1);
  }
  return rest.startsWith(' = ') ? [head[1], rest.slice(3)] : undefined;
}

function unwrapped(member) {
  const inner = member.slice(1, -1);
  return member.startsWith('(') && member.endsWith(')') && splitTopLevel(inner, '|').length === 1
    ? inner.trim()
    : member;
}

function inlineKinds(member) {
  for (const part of splitTopLevel(unwrapped(member), '&')) {
    if (!part.startsWith('{') || !part.endsWith('}')) continue;
    for (const property of splitTopLevel(part.slice(1, -1), ';')) {
      const kind = KIND_MEMBER.exec(property);
      const values = kind && splitUnion(kind[1]);
      if (values?.every((value) => LITERAL.test(value) || SENTINEL.test(value))) return values;
    }
  }
  return undefined;
}

// Whether an object type written inline has a property, other than `kind`, whose type is
// `FutureCase`, as in `{ readonly kind: 'rename'; readonly entity: FutureCase }`: the open
// member of a union told apart by that property as well as by `kind`.
function hasSentinelProperty(member) {
  return [...inlineProperties(member).values()].some((type) => SENTINEL.test(type));
}

// Several members of one `kind` may carry the property, as a second property tells them apart, so
// the values of each are merged under the one name.
function addProperty(properties, name, type, path) {
  const members = splitUnion(type).filter((member) => member !== 'undefined' && member !== 'null');
  const entry = properties.get(name) ?? { members: [], paths: [] };
  for (const member of members) if (!entry.members.includes(member)) entry.members.push(member);
  if (!entry.paths.includes(path)) entry.paths.push(path);
  properties.set(name, entry);
}

// The properties, other than `kind`, of the object types an alias written as an intersection is
// made of, such as `{ readonly outcome: 'a' | 'b' } & (A | B)`.
function inlineProperties(body) {
  const found = new Map();
  for (const part of splitTopLevel(unwrapped(body), '&')) {
    if (!part.startsWith('{') || !part.endsWith('}')) continue;
    for (const [name, type] of writtenProperties(part)) if (name !== 'kind') found.set(name, type);
  }
  return found;
}

function writtenProperties(part) {
  const found = new Map();
  for (const property of splitTopLevel(part.slice(1, -1), ';')) {
    const written = /^(?:readonly )?([A-Za-z_$][\w$]*)\??: (.*)$/.exec(property);
    if (written) found.set(written[1], written[2]);
  }
  return found;
}

// The properties of the members of a union, by `Type.kind.property`, with the values every member
// of that kind gives them. A member written for several kinds counts for each. `FutureCase` on the
// property, as on a migration statement's `entity`, makes the set
// open; a property that tells several members of one kind apart without it is a set like any other.
function memberProperties(name, members) {
  const found = new Map();
  for (const member of members) {
    const kinds = inlineKinds(member);
    if (kinds === undefined) continue;
    for (const kind of kinds.filter((named) => !SENTINEL.test(named))) {
      for (const [property, type] of inlineProperties(member)) {
        const key = `${name}.${kind.slice(1, -1)}.${property}`;
        found.set(key, [...(found.get(key) ?? []), SENTINEL.test(type) ? '(string & {})' : type]);
      }
    }
  }
  return found;
}

// The position of the `>` that closes the `<` at `open`.
function closingAngle(text, open) {
  let depth = 0;
  let quote;
  for (let i = open; i < text.length; i++) {
    const char = text[i];
    if (quote) {
      if (char === '\\') i++;
      else if (char === quote) quote = undefined;
    } else if (char === "'" || char === '"' || char === '`') quote = char;
    else if ('<([{'.includes(char)) depth++;
    else if ('>)]}'.includes(char) && text[i - 1] !== '=' && --depth === 0) return i;
  }
  return undefined;
}

// The properties `Shared` names, or undefined for every property the members share.
function sharedNames(shared, list) {
  if (shared === undefined) return undefined;
  if (shared === 'never') return [];
  const keyOf = /^keyof ([A-Za-z_$][\w$]*)$/.exec(shared);
  if (keyOf) {
    const properties = declarationProperties(keyOf[1], list, new Set());
    return properties === undefined ? undefined : [...properties.keys()];
  }
  return splitUnion(shared).map((name) => name.slice(1, -1));
}

// The member `NonExhaustive<U, K, Shared>` adds for a later value: `K` is `FutureCase`, with the
// properties every member of `U` has, or those `Shared` names, typed as the members type them.
function laterMember(union, key, shared, list) {
  const properties = new Map();
  const members = objectMembers(
    splitUnion(union).filter((member) => member !== 'undefined' && member !== 'null'),
    list,
    new Set(),
  );
  const names = sharedNames(shared, list);
  for (const name of members?.[0]?.properties.keys() ?? []) {
    if (name === key || (names !== undefined && !names.includes(name))) continue;
    if (!members.every((member) => member.properties.has(name))) continue;
    const types = new Set(members.flatMap((member) => splitUnion(member.properties.get(name))));
    properties.set(name, [...types].join(' | '));
  }
  properties.set(key, 'FutureCase');
  return `{ ${[...properties].map(([name, type]) => `readonly ${name}: ${type};`).join(' ')} }`;
}

// The declaration with each `NonExhaustive<…>` written out as the union it stands for, with its
// catch-all member: `(string & {})`, or the member for a later value of the property it names.
function expandNonExhaustive(declaration, list) {
  if (declaration.startsWith('type NonExhaustive<')) return declaration;
  let written = '';
  let index = 0;
  for (;;) {
    NON_EXHAUSTIVE.lastIndex = index;
    const found = NON_EXHAUSTIVE.exec(declaration);
    const open = found && found.index + found[0].length - 1;
    const close = found && closingAngle(declaration, open);
    if (!found || close === undefined) return written + declaration.slice(index);
    const [union, key, shared] = splitTopLevel(declaration.slice(open + 1, close), ',').map(
      (argument) => expandNonExhaustive(argument, list),
    );
    const catchAll =
      key === undefined ? '(string & {})' : laterMember(union, key.slice(1, -1), shared, list);
    written += `${declaration.slice(index, found.index)}(${union} | ${catchAll})`;
    index = close + 1;
  }
}

// Read twice more with each `NonExhaustive<…>` written out, so that a member for a later value
// can take its properties from members that are themselves written with it.
function readList(text) {
  let list = readLines(text, undefined);
  for (let pass = 0; pass < 3; pass++) list = readLines(text, list);
  return list;
}

function readLines(text, known) {
  const aliases = new Map();
  const withKind = new Map();
  const params = new Map();
  const consts = new Map();
  const properties = new Map();
  const declarations = new Map();
  const bases = new Map();
  for (const line of text.split('\n')) {
    const prefix = LINE_PREFIX.exec(line);
    if (!prefix) continue;
    const written = line.slice(prefix[0].length);
    const declaration = known === undefined ? written : expandNonExhaustive(written, known);
    const path = prefix[1] ?? NOT_EXPORTED;
    const kind = KIND_PROPERTY.exec(declaration);
    if (kind) withKind.set(kind[1], splitUnion(kind[2]));
    const declared = DECLARATION_PARAMS.exec(declaration);
    if (declared && !params.has(declared[1])) {
      const constraints = new Map();
      for (const param of splitTopLevel(declared[2], ',')) {
        const constraint = /^([A-Za-z_$][\w$]*) extends (.*?)(?: = .*)?$/.exec(param);
        if (constraint) constraints.set(constraint[1], constraint[2]);
      }
      params.set(declared[1], constraints);
    }
    const constant = CONST.exec(declaration);
    if (constant) consts.set(constant[1], constant[2]);
    const header = DECLARATION.exec(declaration);
    if (header) {
      if (!declarations.has(header[1])) declarations.set(header[1], new Map());
      if (header[2] !== undefined) {
        bases.set(
          header[1],
          splitTopLevel(header[2], ',').map((base) => GENERIC_NAME.exec(base)?.[1] ?? base),
        );
      }
    }
    const property = PROPERTY.exec(declaration);
    if (property) {
      addProperty(properties, `${property[1]}.${property[2]}`, property[3], path);
      if (!declarations.has(property[1])) declarations.set(property[1], new Map());
      if (!STATIC_MEMBER.test(declaration))
        declarations.get(property[1]).set(property[2], property[3]);
    }
    const alias = aliasOf(declaration);
    if (!alias) continue;
    const [name, body] = alias;
    const members = splitUnion(body).filter(
      (member) => member !== 'undefined' && member !== 'null',
    );
    const entry = aliases.get(name) ?? { members, paths: [] };
    if (!entry.paths.includes(path)) entry.paths.push(path);
    aliases.set(name, entry);
    if (members.length === 1) {
      for (const [property, values] of inlineProperties(members[0])) {
        addProperty(properties, `${name}.${property}`, values, path);
      }
    } else {
      for (const [key, types] of memberProperties(name, members)) {
        for (const type of types) addProperty(properties, key, type, path);
      }
    }
  }
  return { aliases, withKind, consts, properties, params, declarations, bases };
}

function shapeOf(name, list, seen = new Set()) {
  const alias = list.aliases.get(name);
  if (alias === undefined) {
    const kinds = list.withKind.get(name);
    if (kinds === undefined || seen.has(name)) return {};
    let open = false;
    let values = 0;
    let named = new Set();
    for (const written of kinds) {
      const kind = list.params.get(name)?.get(written) ?? written;
      if (SENTINEL.test(kind)) open = true;
      else if (LITERAL.test(kind) || FINITE_TEMPLATE.test(kind) || isTemplateWithText(kind)) {
        values++;
        named?.add(kind);
      } else {
        const inner = NAME.test(kind) ? shapeOf(kind, list, new Set([...seen, name])) : {};
        if (inner.shape !== 'literals') return {};
        values += inner.values;
        named = undefined;
      }
    }
    return { shape: 'objects', open, values, kinds: named };
  }
  if (seen.has(name)) return {};
  return shapeOfMembers(alias.members, list, new Set([...seen, name]));
}

// A member whose second property is `FutureCase` opens the set only when every member has the same
// `kind`: with several kinds, a switch over `kind` still checks exhaustively.
function shapeOfMembers(members, list, seen) {
  const shapes = new Set();
  let open = false;
  let openOnSecondProperty = false;
  let values = 0;
  const kinds = new Set();
  let unnamedKinds = 0;
  for (const member of members) {
    if (LITERAL.test(member) || FINITE_TEMPLATE.test(member) || isTemplateWithText(member)) {
      shapes.add('literals');
      values++;
    } else if (OPEN_LITERALS.test(member)) {
      shapes.add('literals');
      open = true;
    } else if (inlineKinds(member) !== undefined) {
      shapes.add('objects');
      const secondProperty = hasSentinelProperty(member);
      openOnSecondProperty ||= secondProperty;
      for (const kind of inlineKinds(member)) {
        if (SENTINEL.test(kind)) open = true;
        else {
          if (!secondProperty || !kinds.has(kind)) values++;
          kinds.add(kind);
        }
      }
    } else if (TUPLE_ITEM.test(member) || OBJECT_VALUE.test(member) || OBJECT_KEY.test(member)) {
      const items = constValues(member, list);
      if (items === undefined || !items.every((item) => LITERAL.test(item))) return {};
      shapes.add('literals');
      values += items.length;
    } else if (NAME.test(member) || GENERIC_NAME.test(member)) {
      const inner = shapeOf(GENERIC_NAME.exec(member)?.[1] ?? member, list, seen);
      if (inner.shape === undefined) return {};
      shapes.add(inner.shape);
      open ||= inner.openOnKind ?? inner.open;
      openOnSecondProperty ||= inner.openOnSecondProperty ?? false;
      if (inner.kinds === undefined) unnamedKinds += inner.values;
      else for (const kind of inner.kinds) kinds.add(kind);
      values += inner.values;
    } else return {};
  }
  if (shapes.size !== 1) return {};
  const [shape] = shapes;
  return {
    shape,
    open: open || (openOnSecondProperty && kinds.size + unnamedKinds <= 1),
    openOnKind: open,
    openOnSecondProperty,
    kinds,
    values,
  };
}

function constValues(member, list) {
  const tuple = TUPLE_ITEM.exec(member);
  const key = OBJECT_KEY.exec(member);
  const type = list.consts.get((tuple ?? key ?? OBJECT_VALUE.exec(member))[1]);
  if (type === undefined) return undefined;
  if (tuple) {
    const items = /^readonly \[(.*)\]$/.exec(type);
    return items ? splitTopLevel(items[1], ',') : undefined;
  }
  const properties = /^\{(.*)\}$/.exec(type);
  if (!properties) return undefined;
  return splitTopLevel(properties[1], ';').map((property) =>
    key
      ? `'${/^(?:readonly )?([\w$]+)\??: /.exec(property)?.[1]}'`
      : property.replace(/^(?:readonly )?[\w$]+\??: /, ''),
  );
}

function objectProperties(body, list, seen) {
  const unwrappedBody = unwrapped(body);
  if (splitTopLevel(unwrappedBody, '|').length !== 1) return undefined;
  const found = new Map();
  for (const written of splitTopLevel(unwrappedBody, '&')) {
    const part = unwrapped(written);
    const named = part.startsWith('{')
      ? part.endsWith('}')
        ? writtenProperties(part)
        : undefined
      : declarationProperties(GENERIC_NAME.exec(part)?.[1] ?? part, list, seen);
    if (named === undefined) return undefined;
    for (const [property, type] of named) found.set(property, type);
  }
  return found;
}

// The properties of a class, an interface or an object-type alias, those of its bases included.
function declarationProperties(name, list, seen) {
  if (!NAME.test(name) || seen.has(name)) return undefined;
  const inner = new Set([...seen, name]);
  const own = list.declarations.get(name);
  if (own === undefined) {
    const alias = list.aliases.get(name);
    return alias && alias.members.length === 1
      ? objectProperties(alias.members[0], list, inner)
      : undefined;
  }
  const found = new Map();
  for (const base of list.bases.get(name) ?? []) {
    for (const [property, type] of declarationProperties(base, list, inner) ?? []) {
      found.set(property, type);
    }
  }
  for (const [property, type] of own) found.set(property, type);
  return found;
}

function objectMembers(members, list, seen) {
  const found = [];
  for (const member of members) {
    const name = GENERIC_NAME.exec(member)?.[1] ?? member;
    const alias = NAME.test(name) && !seen.has(name) ? list.aliases.get(name) : undefined;
    if (alias !== undefined && alias.members.length > 1) {
      const inner = objectMembers(alias.members, list, new Set([...seen, name]));
      if (inner === undefined) return undefined;
      found.push(...inner);
      continue;
    }
    const properties = objectProperties(member, list, seen);
    if (properties === undefined) return undefined;
    found.push({ written: member, properties });
  }
  return found;
}

// A string literal written in either quotes, as one key: the text it holds, as JSON writes it.
const valueKey = (value) =>
  /^['"]/.test(value) ? JSON.stringify(value.slice(1, -1).replace(/\\(['"\\])/g, '$1')) : value;

// Each property that tells the members of a union of objects apart, with the values each member
// gives it. A property qualifies when every member gives it a literal, a union of literals or
// `FutureCase`. One whose values do not overlap between members is taken; failing that, one whose
// values repeat only where each member that shares a value gives that value alone, the one with
// the most values.
function discriminants(members) {
  const qualifying = [];
  for (const property of members[0].properties.keys()) {
    if (property === 'kind') continue;
    const values = members.map(({ properties }) =>
      splitUnion(properties.get(property) ?? '').map(valueKey),
    );
    if (
      values.some(
        (each) =>
          each.length === 0 || !each.every((value) => LITERAL.test(value) || SENTINEL.test(value)),
      )
    ) {
      continue;
    }
    const holders = new Map();
    for (const each of values)
      for (const value of each) holders.set(value, [...(holders.get(value) ?? []), each]);
    if (holders.size < 2) continue;
    const distinct = [...holders.values()].every((held) => held.length === 1);
    const repeatsAlone = [...holders.entries()].every(
      ([value, held]) =>
        held.length === 1 || held.every((each) => each.length === 1 && each[0] === value),
    );
    if (distinct || repeatsAlone)
      qualifying.push({ property, values, distinct, count: holders.size });
  }
  const distinct = qualifying.filter((candidate) => candidate.distinct);
  if (distinct.length > 0) return distinct;
  const most = Math.max(...qualifying.map(({ count }) => count));
  return qualifying.filter(({ count }) => count === most);
}

const isYesOrNo = (values) => {
  const all = new Set(values.flat());
  return all.size === 2 && all.has('true') && all.has('false');
};

// A union of objects whose members do not all have a literal `kind`, read by the property that
// tells them apart, named `Type.property`. A yes-or-no property is complete by its nature and is
// not a set, but the sets on the members of each answer are read, as `Type.false.reason`.
function setsByOtherProperty(name, members, list, paths) {
  const resolved = objectMembers(members, list, new Set([name]));
  if (resolved === undefined || resolved.length < 2) return [];
  const sets = [];
  for (const { property, values } of discriminants(resolved)) {
    if (!isYesOrNo(values)) {
      const named = new Set(values.flat().filter((value) => !SENTINEL.test(value)));
      const open = values.flat().some((value) => SENTINEL.test(value));
      if (named.size >= 2 || open)
        sets.push({ name: `${name}.${property}`, shape: 'objects', property, open, paths });
    }
    resolved.forEach(({ written }, index) => {
      if (NAME.test(written) || GENERIC_NAME.test(written)) return;
      for (const value of values[index].filter((each) => !SENTINEL.test(each))) {
        const label = /^"/.test(value) ? JSON.parse(value) : value;
        for (const [other, type] of inlineProperties(written)) {
          if (other === property) continue;
          for (const path of paths) {
            addProperty(
              list.properties,
              `${name}.${label}.${other}`,
              SENTINEL.test(type) ? '(string & {})' : type,
              path,
            );
          }
        }
      }
    });
  }
  return sets;
}

export function findValueSets(text) {
  const list = readList(text);
  const sets = [];
  for (const [name, { members, paths }] of list.aliases) {
    const sorted = [...paths].sort(compareCodeUnits);
    const { shape, open, values } = shapeOf(name, list);
    if (shape === undefined) {
      sets.push(...setsByOtherProperty(name, members, list, sorted));
      continue;
    }
    if (values < 2 && !open) continue;
    sets.push({ name, shape, open, paths: sorted });
  }
  for (const [name, { members, paths }] of list.properties) {
    if (members.length < 2 || !members.some((member) => LITERAL.test(member))) continue;
    const { shape, open } = shapeOfMembers(members, list, new Set());
    if (shape !== 'literals') continue;
    sets.push({ name, shape, open, paths: [...paths].sort(compareCodeUnits) });
  }
  return sets.sort((a, b) => compareCodeUnits(a.name, b.name));
}

// Whether one member of a union is a catch-all written by hand: `(string & {})`, or an object type
// with a property typed `FutureCase`.
function isHandWrittenCatchAll(member) {
  if (STRING_CATCH_ALL.test(member)) return true;
  return (
    inlineKinds(member)?.some((kind) => SENTINEL.test(kind)) === true || hasSentinelProperty(member)
  );
}

// The unions of strings or objects whose catch-all member is written by hand, outside
// `NonExhaustive<…>`: on a type alias, on a property of a class or interface, or on a property of
// an object type an alias is made of. A prefix template and `(number & {})` stay allowed.
function handWrittenCatchAlls(text) {
  const found = new Map();
  const note = (name, path, members) => {
    if (members.length < 2 || !members.some(isHandWrittenCatchAll)) return;
    const paths = found.get(name) ?? [];
    if (!paths.includes(path)) paths.push(path);
    found.set(name, paths);
  };
  for (const line of text.split('\n')) {
    const prefix = LINE_PREFIX.exec(line);
    if (!prefix) continue;
    const path = prefix[1] ?? NOT_EXPORTED;
    const declaration = line.slice(prefix[0].length).replace(NON_EXHAUSTIVE, 'Wrapped<');
    const property = PROPERTY.exec(declaration);
    if (property) note(`${property[1]}.${property[2]}`, path, splitUnion(property[3]));
    const alias = aliasOf(declaration);
    if (!alias || HELPERS.has(alias[0])) continue;
    const [name, body] = alias;
    const members = splitUnion(body);
    note(name, path, members);
    for (const member of members) {
      for (const [key, type] of inlineProperties(member)) {
        note(`${name}.${key}`, path, splitUnion(type));
      }
    }
  }
  return found;
}

export function checkValueSets(lists, declarations) {
  const problems = [];
  const exported = new Map();
  for (const { package: pkg, text } of lists) {
    for (const set of findValueSets(text)) exported.set(`${pkg}: ${set.name}`, set);
    for (const [name, paths] of handWrittenCatchAlls(text)) {
      problems.push(
        `${pkg}: ${name} (${paths.sort(compareCodeUnits).join(', ')}) writes its catch-all member by hand: write its type with \`NonExhaustive<…>\` from @internal/utils/types`,
      );
    }
  }
  const declared = new Set();
  for (const declaration of declarations) {
    const key = `${declaration.package}: ${declaration.type}`;
    if (declared.has(key)) {
      problems.push(`${key} is declared twice in ${DECLARATIONS_FILE}: keep one entry`);
      continue;
    }
    declared.add(key);
    const unknownKey = Object.keys(declaration).find((name) => !DECLARATION_KEYS.includes(name));
    if (unknownKey !== undefined) {
      problems.push(
        `${key}: the declaration has the key "${unknownKey}", which is not one of ${DECLARATION_KEYS.join(', ')}, in ${DECLARATIONS_FILE}`,
      );
      continue;
    }
    if (!STATUSES.includes(declaration.status)) {
      problems.push(
        `${key}: status "${declaration.status}" is not one of ${STATUSES.join(', ')}, in ${DECLARATIONS_FILE}`,
      );
      continue;
    }
    if (typeof declaration.reason !== 'string' || declaration.reason.trim() === '') {
      problems.push(`${key}: the declaration needs a reason, in ${DECLARATIONS_FILE}`);
      continue;
    }
    const set = exported.get(key);
    if (set === undefined) {
      problems.push(
        `${declaration.type} is declared ${declaration.status} in ${DECLARATIONS_FILE}, but ${declaration.package} has no such set: remove the entry`,
      );
    } else if (set.open) {
      problems.push(
        `${key} carries the catch-all member, so it is open: remove its entry from ${DECLARATIONS_FILE}`,
      );
    }
  }
  for (const [key, set] of exported) {
    if (set.open) continue;
    if (NUMBERED.test(set.name.split('.')[0])) {
      problems.push(
        `${key} (${set.paths.join(', ')}) is on a type with a numbered name, which the bundler may change in the next build, so no entry can name it: give it a stable name, or type it with a declared set`,
      );
      continue;
    }
    if (declared.has(key)) continue;
    problems.push(
      `${key} (${set.paths.join(', ')}) is neither open nor declared: write its type as ${set.shape === 'literals' ? '`NonExhaustive<…>`' : `\`NonExhaustive<…, '${set.property ?? 'kind'}'>\``}, or list it in ${DECLARATIONS_FILE} as ${STATUSES.join(', ')}, with its reason`,
    );
  }
  return problems;
}

export function readPublishedLists(root) {
  const scope = join(root, 'packages', '9-public', '@prisma');
  const lists = [];
  for (const folder of readdirSync(scope).sort(compareCodeUnits)) {
    let text;
    try {
      text = readFileSync(join(scope, folder, LIST_FILE), 'utf8');
    } catch {
      continue;
    }
    lists.push({ package: `@prisma/${folder}`, text });
  }
  return lists;
}

export function readDeclarations(file) {
  return JSON.parse(readFileSync(file, 'utf8')).sets;
}

export function main({ root, stdout = process.stdout, stderr = process.stderr }) {
  const lists = readPublishedLists(root);
  const problems = checkValueSets(lists, readDeclarations(join(root, DECLARATIONS_FILE)));
  for (const problem of problems) stderr.write(`${problem}\n`);
  if (problems.length > 0) return 1;
  const count = lists.reduce((sum, { text }) => sum + findValueSets(text).length, 0);
  stdout.write(`${count} published sets of values, each open or declared\n`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = main({ root: join(fileURLToPath(import.meta.url), '..', '..', '..') });
}
