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
// member counts as one more value. A member whose `kind` is the sentinel `'%future added value'`
// makes the set open, and so does one whose other property is, when every member has the same
// `kind`. Or
// a property of an exported class, interface or object-type alias whose type is written as a union of literals, named
// `Type.property`. A member may name another such alias of the same package, or be the values or
// keys of a constant (`(typeof X)[number]`, `(typeof X)[keyof typeof X]`, `keyof typeof X`). Or a
// union of literals on a property of the members of one `kind` of a union told apart by `kind`,
// named `Type.kind.property`: the values of every member of that kind together, open when one of
// them is the placeholder. Types that are not exported count too, since an exported type that refers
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
  /^(?:abstract )?(?:class|interface) ([A-Za-z_$][\w$]*), (?:(?:readonly|static|protected|public) )*(?:required|optional) property ([A-Za-z_$][\w$]*)\??: (.*)$/;
const KIND_PROPERTY =
  /^(?:class|interface) ([A-Za-z_$][\w$]*), (?:readonly )?(?:required|optional) property kind\??: (.*)$/;
const LITERAL = /^(?:'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?|true|false)$/;
const NAME = /^[A-Za-z_$][\w$]*$/;
const FINITE_TEMPLATE = /^\(?`[^`$]*`(?: & \{\s*\})?\)?$/;
const DECLARATION_PARAMS =
  /^(?:abstract )?(?:class|interface) ([A-Za-z_$][\w$]*)<(.*?)>(?: extends .*| implements .*)?$/;
const OPEN_LITERALS = /^\(?(?:string|number|`[^`]*\$\{(?:string|number)\}[^`]*`) & \{\s*\}\)?$/;
const SENTINEL = /^(['"])%future added value\1$/;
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
      const values = kind && splitTopLevel(kind[1], '|');
      if (values?.every((value) => LITERAL.test(value))) return values;
    }
  }
  return undefined;
}

// Whether an object type written inline has a property, other than `kind`, whose type is the
// sentinel, as in `{ readonly kind: 'rename'; readonly entity: '%future added value' }`: the open
// member of a union told apart by that property as well as by `kind`.
function hasSentinelProperty(member) {
  return [...inlineProperties(member).values()].some((type) => SENTINEL.test(type));
}

// Several members of one `kind` may carry the property, as a second property tells them apart, so
// the values of each are merged under the one name.
function addProperty(properties, name, type, path) {
  const members = splitTopLevel(type, '|').filter(
    (member) => member !== 'undefined' && member !== 'null',
  );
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
    for (const property of splitTopLevel(part.slice(1, -1), ';')) {
      const written = /^(?:readonly )?([A-Za-z_$][\w$]*)\??: (.*)$/.exec(property);
      if (written && written[1] !== 'kind') found.set(written[1], written[2]);
    }
  }
  return found;
}

// The properties of the members of a union, by `Type.kind.property`, with the values every member
// of that kind gives them. A member written for several kinds counts for each. The placeholder
// `'%future added value'` on the property, as on a migration statement's `entity`, makes the set
// open; a property that tells several members of one kind apart without it is a set like any other.
function memberProperties(name, members) {
  const found = new Map();
  for (const member of members) {
    const kinds = inlineKinds(member);
    if (kinds === undefined || kinds.some((kind) => SENTINEL.test(kind))) continue;
    for (const kind of kinds) {
      for (const [property, type] of inlineProperties(member)) {
        const key = `${name}.${kind.slice(1, -1)}.${property}`;
        found.set(key, [...(found.get(key) ?? []), SENTINEL.test(type) ? '(string & {})' : type]);
      }
    }
  }
  return found;
}

function readList(text) {
  const aliases = new Map();
  const withKind = new Map();
  const params = new Map();
  const consts = new Map();
  const properties = new Map();
  for (const line of text.split('\n')) {
    const prefix = LINE_PREFIX.exec(line);
    if (!prefix) continue;
    const declaration = line.slice(prefix[0].length);
    const path = prefix[1] ?? NOT_EXPORTED;
    const kind = KIND_PROPERTY.exec(declaration);
    if (kind) withKind.set(kind[1], splitTopLevel(kind[2], '|'));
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
    const property = PROPERTY.exec(declaration);
    if (property) {
      addProperty(properties, `${property[1]}.${property[2]}`, property[3], path);
    }
    const alias = aliasOf(declaration);
    if (!alias) continue;
    const [name, body] = alias;
    const members = splitTopLevel(body, '|').filter(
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
  return { aliases, withKind, consts, properties, params };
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

// A member whose second property is the sentinel opens the set only when every member has the same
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

export function findValueSets(text) {
  const list = readList(text);
  const sets = [];
  for (const [name, { paths }] of list.aliases) {
    const { shape, open, values } = shapeOf(name, list);
    if (shape === undefined || (values < 2 && !open)) continue;
    sets.push({ name, shape, open, paths: [...paths].sort(compareCodeUnits) });
  }
  for (const [name, { members, paths }] of list.properties) {
    if (members.length < 2 || !members.some((member) => LITERAL.test(member))) continue;
    const { shape, open } = shapeOfMembers(members, list, new Set());
    if (shape !== 'literals') continue;
    sets.push({ name, shape, open, paths: [...paths].sort(compareCodeUnits) });
  }
  return sets.sort((a, b) => compareCodeUnits(a.name, b.name));
}

export function checkValueSets(lists, declarations) {
  const problems = [];
  const exported = new Map();
  for (const { package: pkg, text } of lists) {
    for (const set of findValueSets(text)) exported.set(`${pkg}: ${set.name}`, set);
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
      `${key} (${set.paths.join(', ')}) is neither open nor declared: add ${set.shape === 'literals' ? '`(string & {})`' : "`{ readonly kind: '%future added value' }`"} to its type, or list it in ${DECLARATIONS_FILE} as ${STATUSES.join(', ')}, with its reason`,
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
