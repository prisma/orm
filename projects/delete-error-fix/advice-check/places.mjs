import ts from 'typescript';
import {
  CLOSE,
  Evaluator,
  enclosingFunction,
  NOTHING_GIVEN,
  OPAQUE,
  OPEN,
  textsOf,
} from './evaluate.mjs';

const CODE = /^[A-Z][A-Z0-9]*\.[A-Z][A-Z0-9_]*$/;
const PLACEHOLDER = new RegExp(`${OPEN}[^${CLOSE}]*${CLOSE}`, 'g');
const MAX_CALLERS_DEPTH = 4;

/**
 * The places that put advice on an error, or on a value whose advice goes to one, in one version of the sources.
 *
 * A place is where the property `fix` or `nextActions` is set. It is read once by itself, and once for each caller of the function it stands in when the caller passes the advice or part of it. Each reading is one entry:
 *
 * - `where`: the declarations it goes through, such as `<file>#errorMissingFile`, the outermost caller last
 * - `texts` for `fix`, `actions` for `nextActions`: what it can give
 * - `whys` and `messages`: what else the error says there
 */
export class Places {
  #sources;
  #evaluator;
  #callers = new Map();
  fixes = [];
  nextActions = [];
  /** The declarations that raise an error with everything an object they are given has, so with its advice too. */
  spreads = new Set();
  /** Whole texts that can't be followed to what they say. */
  unfollowed = [];

  constructor(sources) {
    this.#sources = sources;
    this.#evaluator = new Evaluator(sources);
    for (const file of sources.matching(/\b(fix|nextActions)\b/)) {
      const visit = (node) => {
        const set = advicePropertyAt(node);
        if (set !== undefined) this.#read(set);
        if (
          ts.isSpreadAssignment(node) &&
          (ts.isCallExpression(node.parent.parent) || ts.isNewExpression(node.parent.parent)) &&
          this.#evaluator
            .eval(node.expression)
            .some((alt) => alt.k === 'unk' || alt.rest?.length > 0)
        ) {
          this.spreads.add(declarationKey(node));
        }
        ts.forEachChild(node, visit);
      };
      visit(file);
    }
  }

  #read({ name, value, node }) {
    const evaluate = (env) => {
      this.#evaluator.unbound = new Set();
      const given = this.#evaluator.eval(value, env);
      const actions = name === 'nextActions' ? this.#actions(given) : [];
      const texts = name === 'fix' ? textsOf(given) : actions.map(({ text }) => text);
      return { given, texts, actions, unbound: this.#evaluator.unbound };
    };
    const add = (found, where, env) => {
      const entry = {
        where,
        line: lineOf(node),
        // `fix` and `nextActions` of one error are read as two entries with the same `error`.
        error: `${lineOf(objectAround(node))} ${where.join(' ')}`,
        source: value.getText(),
        texts: found.texts,
        actions: found.actions,
        ...this.#around(node, env),
      };
      if (name === 'nextActions') this.nextActions.push(entry);
      else if (found.texts.length > 0) {
        this.fixes.push(entry);
        for (const text of found.texts) {
          if (text.includes(OPAQUE) && !isCopy(text)) this.unfollowed.push({ ...entry, text });
        }
      }
    };
    // `calls` leads from the function the place stands in to a caller, a caller of that, and so on.
    const expand = (found, where, calls, fn) => {
      if (fn === undefined || calls.length >= MAX_CALLERS_DEPTH || found.unbound.size === 0)
        return false;
      if (found.texts.every(isCopy)) return false;
      if (![...found.unbound].some((parameter) => parameter.parent === fn)) {
        return expand(found, where, calls, enclosingFunction(fn));
      }
      let all = true;
      let any = false;
      for (const call of this.callersOf(fn)) {
        const through = [...calls, { fn, call }];
        const env = this.#given(through);
        const inCaller = evaluate(env);
        if (totalProse(inCaller.texts) <= totalProse(found.texts)) {
          all = false;
          continue;
        }
        any = true;
        const names = [...where, declarationKey(call)];
        if (!expand(inCaller, names, through, enclosingFunction(call))) add(inCaller, names, env);
      }
      return any && all;
    };
    const alone = evaluate(NOTHING_GIVEN);
    const where = [declarationKey(node)];
    if (!expand(alone, where, [], enclosingFunction(node))) add(alone, where, NOTHING_GIVEN);
  }

  /** The parameters of the functions along a chain of calls, with what each call gives. */
  #given(calls) {
    let env = NOTHING_GIVEN;
    for (const { fn, call } of calls.toReversed()) {
      const outer = env;
      const args = argumentsOf(call).map((argument, i) => () => {
        const parameter = fn.parameters[Math.min(i, fn.parameters.length - 1)];
        const name =
          parameter !== undefined && ts.isIdentifier(parameter.name) ? parameter.name.text : '';
        return textOnly(this.#evaluator.eval(argument, outer), name);
      });
      env = this.#evaluator.bind(fn, args, outer);
    }
    return env;
  }

  /** The actions of a list, each with the text the command line prints for it. */
  #actions(value) {
    const lists = value.filter((alt) => alt.k === 'arr');
    const unknown = value
      .filter((alt) => alt.k === 'unk')
      .map((alt) => ({ kind: undefined, text: `${OPEN}${alt.src}${CLOSE}` }));
    const actions = lists.flatMap((list) =>
      list.items.flatMap((item) =>
        item.flatMap((alt) => {
          if (alt.k === 'unk') return [{ kind: undefined, text: `${OPEN}${alt.src}${CLOSE}` }];
          if (alt.k !== 'obj') return [];
          const read = (name) => textsOf(this.#evaluator.property([alt], name));
          const targets = [...read('command'), ...read('url')];
          const labels = read('label');
          const count = Math.max(labels.length, targets.length, 1);
          return Array.from({ length: count }, (_, i) => {
            const label = labels[i % Math.max(labels.length, 1)] ?? '';
            const target = targets.length === 0 ? undefined : targets[i % targets.length];
            return {
              kind: read('kind')[0],
              text: target === undefined ? label : `${label}: ${target}`,
            };
          });
        }),
      ),
    );
    return [...unknown, ...actions];
  }

  /** The code, `why` and message of the error that a property is set on, where they stand beside it. */
  #around(node, env) {
    let at = node;
    while (at !== undefined && !ts.isObjectLiteralExpression(at) && !ts.isStatement(at))
      at = at.parent;
    const whys = [];
    const strings = [];
    while (at !== undefined && !ts.isStatement(at)) {
      if (ts.isObjectLiteralExpression(at)) {
        whys.push(...textsOf(this.#evaluator.property(this.#evaluator.eval(at, env), 'why')));
      } else if (ts.isCallExpression(at) || ts.isNewExpression(at)) {
        for (const argument of argumentsOf(at)) {
          if (!ts.isObjectLiteralExpression(argument))
            strings.push(...textsOf(this.#evaluator.eval(argument, env)));
        }
      }
      at = at.parent;
    }
    return {
      whys,
      codes: strings.filter((text) => CODE.test(text)),
      messages: strings.filter((text) => !CODE.test(text)),
    };
  }

  /** What the errors say that a declaration's advice goes to: the `why` and message of each call in a function that uses the declaration. */
  saidWhereUsed(key) {
    const [path, name] = key.split('#');
    const base = name.split('.')[0];
    const file = this.#sources.file(path);
    const declaration = this.#sources.topLevel(file).get(base);
    if (declaration === undefined) return [];
    const said = [];
    const seen = new Set();
    for (const user of this.#sources.matching(new RegExp(`\\b${escaped(base)}\\b`))) {
      const visit = (node) => {
        if (
          ts.isIdentifier(node) &&
          node.text === base &&
          node.parent !== declaration &&
          this.#evaluator.declarationOf(node) === declaration
        ) {
          const statement = topLevelStatement(node);
          if (!seen.has(statement)) {
            seen.add(statement);
            this.#saidIn(statement, said);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(user);
    }
    return said;
  }

  #saidIn(statement, said) {
    const visit = (node) => {
      if (
        ts.isObjectLiteralExpression(node) &&
        node.properties.some((member) => member.name?.getText() === 'why') &&
        (ts.isCallExpression(node.parent) || ts.isNewExpression(node.parent))
      ) {
        const { whys, messages } = this.#around(node, NOTHING_GIVEN);
        said.push(...whys, ...messages);
      }
      ts.forEachChild(node, visit);
    };
    visit(statement);
  }

  callersOf(fn) {
    let calls = this.#callers.get(fn);
    if (calls !== undefined) return calls;
    calls = [];
    this.#callers.set(fn, calls);
    const isMethod = ts.isMethodDeclaration(fn);
    const owner = ts.isConstructorDeclaration(fn) ? fn.parent : fn;
    const declaration =
      owner.name === undefined && ts.isVariableDeclaration(owner.parent) ? owner.parent : owner;
    const name = declaration.name?.getText();
    if (name === undefined) return calls;
    const files = isMethod
      ? [fn.getSourceFile()]
      : this.#sources.matching(new RegExp(`\\b${escaped(name)}\\s*[(<]`));
    for (const file of files) {
      const visit = (node) => {
        if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
          const callee = node.expression;
          if (
            isMethod
              ? ts.isPropertyAccessExpression(callee) && callee.name.text === name
              : ts.isIdentifier(callee) &&
                callee.text === name &&
                this.#evaluator.declarationOf(callee) === declaration
          ) {
            calls.push(node);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(file);
    }
    return calls;
  }
}

const escaped = (name) => name.replaceAll('$', '\\$');

const argumentsOf = (call) =>
  (call.arguments ?? []).map((argument) =>
    ts.isSpreadElement(argument) ? argument.expression : argument,
  );

/** Whether a text is only what another value has in its `fix` or `nextActions`. */
export function isCopy(text) {
  return (
    proseIn(text) === 0 &&
    (text.match(PLACEHOLDER) ?? []).some((part) => /\.(fix|nextActions)\b/.test(part))
  );
}

/** How many words a text has outside its placeholders. */
export function proseIn(text) {
  return text
    .replace(PLACEHOLDER, ' ')
    .split(/\s+/)
    .filter((word) => /[A-Za-z]{2,}/.test(word)).length;
}

/** A value a caller gives, with only its texts of more than one word: anything else keeps the name it has in the function that is called, so that it has the same name whoever calls. */
function textOnly(value, name) {
  const named = (part) => (name === '' ? part : `${name}.${part}`);
  return value.map((alt) => {
    if (alt.k === 'str') return proseIn(alt.s) >= 2 ? alt : { k: 'unk', src: name };
    if (alt.k === 'lit') return typeof alt.v === 'number' ? { k: 'unk', src: name } : alt;
    if (alt.k === 'unk') return isCopy(`${OPEN}${alt.src}${CLOSE}`) ? alt : { k: 'unk', src: name };
    if (alt.k === 'arr')
      return { k: 'arr', items: alt.items.map((item) => textOnly(item, `${name}[]`)) };
    if (alt.k !== 'obj') return alt;
    const props = new Map(
      [...alt.props].map(([key, read]) => [
        key,
        // Advice that a caller sets by its name is a place of its own.
        () =>
          key === 'fix' || key === 'nextActions'
            ? [{ k: 'unk', src: named(key) }]
            : textOnly(read(), named(key)),
      ]),
    );
    return { k: 'obj', props, rest: alt.rest.length === 0 ? [] : [name] };
  });
}

const totalProse = (texts) => texts.reduce((sum, text) => sum + proseIn(text), 0);

/** The property `fix` or `nextActions` that a node sets, with the expression it sets it to. */
function advicePropertyAt(node) {
  const isAdvice = (name) => name === 'fix' || name === 'nextActions';
  if (
    ts.isObjectLiteralElement(node) &&
    node.name !== undefined &&
    !ts.isComputedPropertyName(node.name) &&
    isAdvice(node.name.text)
  ) {
    if (ts.isPropertyAssignment(node))
      return { name: node.name.text, value: node.initializer, node };
    if (ts.isShorthandPropertyAssignment(node))
      return { name: node.name.text, value: node.name, node };
  }
  if (
    ts.isCallExpression(node) &&
    node.expression.getText() === 'ifDefined' &&
    ts.isStringLiteralLike(node.arguments[0]) &&
    isAdvice(node.arguments[0].text)
  ) {
    return { name: node.arguments[0].text, value: node.arguments[1], node };
  }
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    ts.isPropertyAccessExpression(node.left) &&
    isAdvice(node.left.name.text)
  ) {
    return { name: node.left.name.text, value: node.right, node };
  }
  return undefined;
}

const lineOf = (node) => {
  const file = node.getSourceFile();
  return `${file.fileName}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
};

function objectAround(node) {
  let at = node;
  while (!ts.isObjectLiteralExpression(at) && !ts.isStatement(at)) at = at.parent;
  return at;
}

function topLevelStatement(node) {
  let at = node;
  while (!ts.isSourceFile(at.parent)) at = at.parent;
  return at;
}

/** The declaration a node stands in, as `<file>#<name>`, with the method or the property of a constant it stands in. */
export function declarationKey(node) {
  const path = [];
  let at = node;
  while (!ts.isSourceFile(at.parent)) {
    at = at.parent;
    if (
      ts.isMethodDeclaration(at) ||
      ts.isClassDeclaration(at) ||
      ts.isFunctionDeclaration(at) ||
      ts.isVariableDeclaration(at) ||
      ts.isPropertyAssignment(at)
    ) {
      path.unshift({ name: at.name?.getText() ?? 'default', at });
    } else if (ts.isConstructorDeclaration(at)) path.unshift({ name: 'constructor', at });
  }
  const outermost = path[0]?.at;
  const isConstant =
    outermost !== undefined &&
    ts.isVariableDeclaration(outermost) &&
    !isFunctionValue(outermost.initializer);
  const isClass = outermost !== undefined && ts.isClassDeclaration(outermost);
  const names = path.slice(0, isConstant ? undefined : isClass ? 2 : 1).map(({ name }) => name);
  return `${node.getSourceFile().fileName}#${names.join('.') || 'top'}`;
}

function isFunctionValue(node) {
  return node !== undefined && (ts.isArrowFunction(node) || ts.isFunctionExpression(node));
}
