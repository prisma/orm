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

const PLACEHOLDER = new RegExp(`${OPEN}[^${CLOSE}]*${CLOSE}`, 'g');
const MAX_CALLERS_DEPTH = 4;

/**
 * The places that put advice on an error, or on a value whose advice goes to one, in one version of the sources.
 *
 * A place is where the property `fix` or `nextActions` is set. It is read once by itself, and once for each caller of the function it stands in when the caller passes the advice or part of it. Each reading is one entry:
 *
 * - `where`: the declarations it goes through, such as `<file>#errorMissingFile`, the outermost caller last
 * - `texts`: for `fix`, each text it can give; for `nextActions`, the text of each action
 * - `lists`: for `nextActions`, each list it can give, as the texts that each of its actions can have
 * - `forms`: the same texts or lists for printing, `{ when, parts }`, with the conditions they depend on
 * - `raisedBy`: the call that the error is raised with, without the advice; empty where the advice doesn't stand in such a call
 * - `standsUnder`: the conditions that the function sets before it gets there
 * - `said`: what else the error says there, as a list for `why` and one for each argument of the call, each with every text it can be
 */
export class Places {
  #sources;
  #evaluator;
  #callers = new Map();
  fixes = [];
  nextActions = [];
  /** The lists of actions in constants, which have no property `nextActions` around them. */
  constants = [];
  /** The calls that spread an object known only at run time into the options of an error (`{ ...options }`), which can pass advice on. */
  spreads = [];
  /** Advice whose text can't be worked out from the source, for example because a recursive function builds it. */
  unfollowed = [];

  constructor(sources) {
    this.#sources = sources;
    this.#evaluator = new Evaluator(sources);
    for (const file of sources.matching(/\b(fix|nextActions|NextAction)\b/)) {
      const visit = (node) => {
        const set = advicePropertyAt(node);
        if (set !== undefined) this.#read(set);
        if (isActionListInConstant(node)) {
          this.constants.push({
            where: [declarationKey(node.elements[0])],
            line: lineOf(node),
            error: lineOf(node),
            source: '',
            lists: this.#lists(this.#evaluator.eval(node)),
            forms: this.#listForms(this.#evaluator.eval(node)),
            raisedBy: '',
            standsUnder: [],
            raisedAt: lineOf(node),
            texts: [],
            said: [],
          });
        }
        if (
          ts.isSpreadAssignment(node) &&
          (ts.isCallExpression(node.parent.parent) || ts.isNewExpression(node.parent.parent)) &&
          this.#evaluator
            .eval(node.expression)
            .some((alt) => alt.k === 'unk' || alt.rest?.length > 0)
        ) {
          this.spreads.push({ where: [declarationKey(node)], raisedAt: raisedAt(node) });
        }
        ts.forEachChild(node, visit);
      };
      visit(file);
    }
  }

  /** Whether this version has the declaration that a key names, whatever it holds. */
  declares(key) {
    const [path, name] = key.split('#');
    return (
      this.#sources.has(path) &&
      this.#sources.topLevel(this.#sources.file(path)).has(name.split('.')[0])
    );
  }

  #read({ name, value, node }) {
    const evaluate = (env) => {
      this.#evaluator.unbound = new Set();
      const given = this.#evaluator.eval(value, env);
      const lists = name === 'nextActions' ? this.#lists(given) : [];
      const texts = name === 'fix' ? textsOf(given) : [...new Set(lists.flat(2))];
      const forms = name === 'fix' ? textForms(given) : this.#listForms(given);
      return { texts, lists, forms, unbound: this.#evaluator.unbound };
    };
    const add = (found, where, env, readings, calls) => {
      const entry = {
        where,
        line: lineOf(node),
        // `fix` and `nextActions` of one error are read as two entries with the same `error`. Two calls in one function are two errors.
        error: [
          lineOf(objectAround(node)),
          ...where,
          ...calls.map(({ call }) => lineOf(call)),
        ].join(' '),
        source: value.getText(),
        texts: found.texts,
        lists: found.lists,
        forms: found.forms,
        raisedBy: raisedBy(node),
        raisedAt: raisedAt(node),
        standsUnder: standsUnder(node),
        said: this.#around(node, env),
        readings,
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
    const expand = (found, where, calls, fn, outer) => {
      if (fn === undefined || calls.length >= MAX_CALLERS_DEPTH || found.unbound.size === 0)
        return false;
      if (found.texts.every(isCopy)) return false;
      if (![...found.unbound].some((parameter) => parameter.parent === fn)) {
        return expand(found, where, calls, enclosingFunction(fn), outer);
      }
      const readings = [...outer, { where, texts: found.texts }];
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
        if (!expand(inCaller, names, through, enclosingFunction(call), readings))
          add(inCaller, names, env, readings, through);
      }
      return any && all;
    };
    const alone = evaluate(NOTHING_GIVEN);
    const where = [declarationKey(node)];
    if (!expand(alone, where, [], enclosingFunction(node), []))
      add(alone, where, NOTHING_GIVEN, [], []);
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

  /** The lists of actions that a value can be, each action as the texts that the command line can print for it. */
  #lists(value) {
    return value.flatMap((alt) => {
      if (alt.k === 'unk') return [[[`${OPEN}${alt.src}${CLOSE}`]]];
      if (alt.k !== 'arr') return [];
      return [
        alt.items.map((item) => [...new Set(item.flatMap((action) => this.#actionTexts(action)))]),
      ];
    });
  }

  /** The lists of actions that a value can be, with their conditions. */
  #listForms(value) {
    return value.flatMap((alt) => {
      if (alt.k === 'unk')
        return [{ when: alt.when, parts: textForms([alt]).flatMap((f) => f.parts) }];
      if (alt.k !== 'arr') return [];
      const parts = alt.items.flat().flatMap((action) => this.#actionForms(action));
      return [{ when: alt.when, parts }];
    });
  }

  #actionForms(action) {
    if (action.k === 'unk') return textForms([action]).flatMap(({ parts }) => parts);
    if (action.k !== 'obj') return [];
    const read = (name) =>
      textForms(this.#evaluator.property([{ ...action, when: undefined }], name)).map(
        ({ when, parts: [part] }) => ({ ...part, when }),
      );
    const targets = [...read('command'), ...read('url')];
    const labels = read('label');
    const both = (...conditions) => {
      const all = [...new Set(conditions.flatMap((when) => when ?? []))];
      return all.length === 0 ? undefined : all;
    };
    if (targets.length === 0) {
      return labels.map((label) => ({ ...label, when: both(action.when, label.when) }));
    }
    if (labels.length > 1 && targets.length > 1) {
      // Which command goes with which label isn't known, so they aren't printed as pairs.
      const commands = [...new Set(targets.map(({ said }) => said))].join(' | ');
      return [
        ...labels.map((label) => ({ ...label, when: both(action.when, label.when) })),
        { text: commands, said: `with one of these: ${commands}`, when: action.when },
      ];
    }
    return Array.from({ length: Math.max(labels.length, targets.length) }, (_, i) => {
      const label = labels[i % Math.max(labels.length, 1)] ?? { text: '', said: '' };
      const target = targets[i % targets.length];
      return {
        text: `${label.text}: ${target.text}`,
        said: `${label.said}: ${target.said}`,
        when: both(action.when, label.when, target.when),
      };
    });
  }

  #actionTexts(action) {
    if (action.k === 'unk') return [`${OPEN}${action.src}${CLOSE}`];
    if (action.k !== 'obj') return [];
    const read = (name) => textsOf(this.#evaluator.property([action], name));
    const targets = [...read('command'), ...read('url')];
    const labels = read('label');
    if (targets.length === 0) return labels;
    return Array.from({ length: Math.max(labels.length, targets.length) }, (_, i) => {
      const label = labels[i % Math.max(labels.length, 1)] ?? '';
      return `${label}: ${targets[i % targets.length]}`;
    });
  }

  /** The `why` beside a property, and the arguments of the call that the object it stands in is given to. */
  #around(node, env) {
    let at = node;
    while (at !== undefined && !ts.isObjectLiteralExpression(at) && !ts.isStatement(at))
      at = at.parent;
    const said = [];
    while (at !== undefined && !ts.isStatement(at)) {
      if (ts.isObjectLiteralExpression(at)) {
        said.push(textsOf(this.#evaluator.property(this.#evaluator.eval(at, env), 'why')));
      } else if (ts.isCallExpression(at) || ts.isNewExpression(at)) {
        for (const argument of argumentsOf(at)) {
          if (!ts.isObjectLiteralExpression(argument)) {
            said.push(textsOf(this.#evaluator.eval(argument, env)));
          }
        }
      }
      at = at.parent;
    }
    return said.filter((texts) => texts.some((text) => proseIn(text) > 1));
  }

  /** The `why` and message texts of the errors that use a declaration, such as a constant with actions. If it is used in an object that has a `why`, that object is the error. Otherwise all errors with a `why` in the function that uses it count. */
  saidWhereUsed(key) {
    const known = this.#said.get(key);
    if (known !== undefined) return known;
    const said = [];
    this.#said.set(key, said);
    const [path, name] = key.split('#');
    if (!this.#sources.has(path)) return said;
    const base = name.split('.')[0];
    const declaration = this.#sources.topLevel(this.#sources.file(path)).get(base);
    if (declaration === undefined) return said;
    const seen = new Set();
    const add = (literal) => {
      if (seen.has(literal)) return;
      seen.add(literal);
      said.push(this.#around(literal.properties[0], NOTHING_GIVEN));
    };
    for (const user of this.#sources.matching(new RegExp(`\\b${escaped(base)}\\b`))) {
      const visit = (node) => {
        if (
          ts.isIdentifier(node) &&
          node.text === base &&
          node.parent !== declaration &&
          !ts.isImportSpecifier(node.parent) &&
          this.#evaluator.declarationOf(node) === declaration
        ) {
          const beside = objectWithWhy(node);
          if (beside !== undefined) add(beside);
          else errorsWithWhy(topLevelStatement(node)).forEach(add);
        }
        ts.forEachChild(node, visit);
      };
      visit(user);
    }
    return said;
  }

  #said = new Map();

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

/** The texts a value can give, each as a form with one part. */
function textForms(value) {
  return value
    .filter((alt) => alt.k === 'str' || alt.k === 'unk')
    .map((alt) => {
      const text = alt.k === 'str' ? alt.s : `${OPEN}${alt.src}${CLOSE}`;
      return { when: alt.when, parts: [{ text, said: alt.said ?? text }] };
    });
}

/** The call or `new` that an object with advice is given to, if it is given to one directly. */
function raisingCall(node) {
  let at = objectAround(node);
  while (
    at.parent !== undefined &&
    !ts.isStatement(at) &&
    !ts.isCallExpression(at) &&
    !ts.isNewExpression(at)
  ) {
    at = at.parent;
  }
  return ts.isCallExpression(at) || ts.isNewExpression(at) ? at : undefined;
}

const raisedAt = (node) => {
  const call = raisingCall(node);
  return call === undefined ? declarationKey(node) : lineOf(call);
};

/** The call that raises an error, without the object that holds its advice, by which the same error is known in both versions. */
function raisedBy(node) {
  const call = raisingCall(node);
  if (call === undefined) return '';
  const around = objectAround(node);
  const others = argumentsOf(call)
    .filter((argument) => argument.pos > around.pos || argument.end < around.pos)
    .map((argument) => argument.getText());
  return `${call.expression.getText()}(${others.join(', ')})`.replace(/\s+/g, ' ');
}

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

/** Keeps the texts of two or more words in an argument, and replaces other values with the parameter's name. So advice from different callers differs only where its wording does. */
function textOnly(value, name) {
  const named = (part) => (name === '' ? part : `${name}.${part}`);
  return value.map((alt) => {
    if (alt.k === 'str') return proseIn(alt.s) >= 2 ? alt : { k: 'unk', src: name, when: alt.when };
    if (alt.k === 'lit') return typeof alt.v === 'number' ? { k: 'unk', src: name } : alt;
    if (alt.k === 'unk')
      return isCopy(`${OPEN}${alt.src}${CLOSE}`) ? alt : { k: 'unk', src: name, when: alt.when };
    if (alt.k === 'arr')
      return { ...alt, items: alt.items.map((item) => textOnly(item, `${name}[]`)) };
    if (alt.k !== 'obj') return alt;
    const props = new Map(
      [...alt.props].map(([key, read]) => [
        key,
        // A `fix` or `nextActions` in the caller's object is read as a separate place, so it isn't read again here.
        () =>
          key === 'fix' || key === 'nextActions'
            ? [{ k: 'unk', src: named(key) }]
            : textOnly(read(), named(key)),
      ]),
    );
    return { ...alt, props, rest: alt.rest.length === 0 ? [] : [name] };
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

/** The conditions under which a function gets to a node: those of the branches around it, and those of the earlier branches that end the function. */
function standsUnder(node) {
  const conditions = [];
  const text = (condition) => {
    const whole = condition.getText().replace(/\s+/g, ' ');
    return whole.length > 90 ? `${whole.slice(0, 90)}…` : whole;
  };
  let at = objectAround(node);
  while (at.parent !== undefined && !ts.isSourceFile(at.parent)) {
    const parent = at.parent;
    if (ts.isConditionalExpression(parent) && at !== parent.condition) {
      conditions.unshift(
        at === parent.whenTrue ? text(parent.condition) : `not (${text(parent.condition)})`,
      );
    } else if (ts.isIfStatement(parent) && at !== parent.expression) {
      conditions.unshift(
        at === parent.thenStatement ? text(parent.expression) : `not (${text(parent.expression)})`,
      );
    } else if (ts.isCaseOrDefaultClause(parent) && at !== parent.expression) {
      const on = text(parent.parent.parent.expression);
      conditions.unshift(
        ts.isCaseClause(parent) ? `${on} is ${text(parent.expression)}` : `${on} is anything else`,
      );
    }
    if (ts.isBlock(parent) || ts.isCaseOrDefaultClause(parent)) {
      const earlier = parent.statements
        .slice(0, Math.max(parent.statements.indexOf(at), 0))
        .filter((statement) => ts.isIfStatement(statement) && endsFunction(statement.thenStatement))
        .map((statement) => `not (${text(statement.expression)})`);
      conditions.unshift(...earlier);
    }
    at = parent;
  }
  return conditions;
}

function endsFunction(statement) {
  const last = ts.isBlock(statement) ? statement.statements.at(-1) : statement;
  return last !== undefined && (ts.isReturnStatement(last) || ts.isThrowStatement(last));
}

const lineOf = (node) => {
  const file = node.getSourceFile();
  return `${file.fileName}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
};

/** The object around a node that has a `why`, within the same statement. */
function objectWithWhy(node) {
  let at = node.parent;
  while (at !== undefined && !ts.isStatement(at)) {
    if (ts.isObjectLiteralExpression(at) && hasWhy(at)) return at;
    at = at.parent;
  }
  return undefined;
}

const hasWhy = (literal) => literal.properties.some((member) => member.name?.getText() === 'why');

function errorsWithWhy(statement) {
  const found = [];
  const visit = (node) => {
    if (
      ts.isObjectLiteralExpression(node) &&
      hasWhy(node) &&
      (ts.isCallExpression(node.parent) || ts.isNewExpression(node.parent))
    ) {
      found.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(statement);
  return found;
}

/** Whether a node is a list of actions that a constant holds, by itself or as one of its properties. */
function isActionListInConstant(node) {
  if (!ts.isArrayLiteralExpression(node) || enclosingFunction(node) !== undefined) return false;
  return node.elements.some(
    (element) =>
      ts.isObjectLiteralExpression(element) &&
      element.properties.some((member) => member.name?.getText() === 'label'),
  );
}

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
