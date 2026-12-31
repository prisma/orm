import ts from 'typescript';
import { declarationsIn } from './sources.mjs';

/**
 * What an expression can give, read from the source without running it. A value is the list of its alternatives:
 *
 * - `{ k: 'str', s }`: text, in which `OPEN name CLOSE` stands for a part known only at run time
 * - `{ k: 'lit', v }`: `undefined`, `null`, a boolean or a number
 * - `{ k: 'obj', props, rest }`: an object; `rest` names the unknown objects spread into it
 * - `{ k: 'arr', items }`: a list, with every item it can hold
 * - `{ k: 'fn', node, env }`: a function
 * - `{ k: 'unk', src }`: known only at run time; `src` names it the same way wherever it is read
 *
 * An alternative that holds only under a condition has it in `when`, a list of source texts. A text put together from parts that have conditions has them in `said`, which is `s` with `⟦when condition: part⟧` around each.
 */
export const OPEN = '\uE000';
export const CLOSE = '\uE001';
/** Marks the name of a call whose function has texts of its own that could not be followed. */
export const OPAQUE = '\uE002';

const PLACEHOLDER = new RegExp(`${OPEN}[^${CLOSE}]*${CLOSE}`, 'g');
const MAX_CALL_DEPTH = 10;
const MAX_NAME_LENGTH = 160;
const MAX_NAMED_TEXT = 30;
const MAX_CONDITION_LENGTH = 90;
/** The environment outside every call, in which no parameter has a value. */
export const NOTHING_GIVEN = new Map();

const PASS_THROUGH = new Set([
  'blindCast',
  'castAs',
  'freeze',
  'printableNextActions',
  'String',
  'from',
]);

const str = (s) => ({ k: 'str', s });
const lit = (v) => ({ k: 'lit', v });
const unk = (src) => ({
  k: 'unk',
  src: src.length > MAX_NAME_LENGTH ? `${src.slice(0, MAX_NAME_LENGTH)}…` : src,
});
const UNDEFINED = [lit(undefined)];

const isUndefined = (alt) => alt.k === 'lit' && (alt.v === undefined || alt.v === null);

/** The alternatives without repetition. One that holds under several conditions keeps them all; one that also holds without any keeps none. */
function distinct(alternatives) {
  const seen = new Map();
  for (const alt of alternatives) {
    const key =
      alt.k === 'str'
        ? `s${alt.said ?? alt.s}`
        : alt.k === 'lit'
          ? `l${alt.v}`
          : alt.k === 'unk'
            ? `u${alt.src}`
            : alt;
    const before = seen.get(key);
    if (before === undefined) seen.set(key, alt);
    else if (before.when !== undefined) {
      const either =
        alt.when === undefined || whenText(alt.when) === whenText(before.when)
          ? alt.when
          : [`${whenText(before.when)} or ${whenText(alt.when)}`];
      seen.set(key, { ...before, when: either });
    }
  }
  return [...seen.values()];
}

const union = (...values) => distinct(values.flat());

export const whenText = (when) => when.join(' and ');

/** Adds the conditions in `when` to those that each alternative already has. */
export const under = (when, value) =>
  when === undefined || when.length === 0
    ? value
    : value.map((alt) => ({ ...alt, when: [...new Set([...when, ...(alt.when ?? [])])] }));

const conditionOf = (node) => {
  const text = node.getText().replace(/\s+/g, ' ');
  return text.length > MAX_CONDITION_LENGTH ? `${text.slice(0, MAX_CONDITION_LENGTH)}…` : text;
};

/** Whether a value has advice in it: a text of two words or more, an action, or a list with one. Conditions on anything else, such as a flag of a command, aren't followed. */
function hasAdvice(value, depth = 0) {
  return value.some((alt) => {
    if (alt.k === 'str') {
      return (alt.s.replace(PLACEHOLDER, '').match(/[A-Za-z]{2,}/g) ?? []).length >= 2;
    }
    if (alt.k === 'arr') return depth < 3 && alt.items.some((item) => hasAdvice(item, depth + 1));
    return alt.k === 'obj' && ['label', 'fix', 'nextActions'].some((name) => alt.props.has(name));
  });
}

/** The alternatives of several branches, each with the condition it is taken under. */
function branched(branches) {
  return branches.some(([, value]) => hasAdvice(value))
    ? union(...branches.map(([when, value]) => under([when], value)))
    : union(...branches.map(([, value]) => value));
}

/** The texts a value can give inside a longer text, as `{ s, said }`. */
function embedded(value) {
  const seen = new Map();
  for (const alt of value) {
    const s =
      alt.k === 'str'
        ? alt.s
        : alt.k === 'lit'
          ? isUndefined(alt)
            ? ''
            : String(alt.v)
          : `${OPEN}${nameOf(alt)}${CLOSE}`;
    const plain = alt.said ?? s;
    const said =
      alt.when === undefined || plain === '' ? plain : `⟦when ${whenText(alt.when)}: ${plain}⟧`;
    if (!seen.has(said)) seen.set(said, { s, said });
  }
  return seen.size === 0 ? [{ s: '', said: '' }] : [...seen.values()];
}

function nameOf(alt) {
  switch (alt.k) {
    case 'unk':
      return alt.src;
    case 'str':
      return alt.s.length > MAX_NAMED_TEXT || alt.s.includes(OPEN) ? '"…"' : JSON.stringify(alt.s);
    case 'lit':
      return String(alt.v);
    case 'arr':
      return `[${alt.items.map(valueName).join(', ')}]`;
    case 'fn':
      return 'function';
    default:
      return '{…}';
  }
}

const valueName = (value) => value.map(nameOf).join('|');

/** Texts in which every alternative of every part occurs at least once. All combinations would be too many, and hold no further words. */
function joined(parts) {
  const length = Math.max(1, ...parts.map((part) => part.length));
  return distinct(
    Array.from({ length }, (_, i) => {
      const chosen = parts.map((part) => part[i % part.length]);
      const s = chosen.map((part) => part.s).join('');
      const said = chosen.map((part) => part.said).join('');
      return said === s ? str(s) : { ...str(s), said };
    }),
  );
}

const literal = (s) => [{ s, said: s }];

const isFunction = (node) =>
  ts.isFunctionDeclaration(node) ||
  ts.isFunctionExpression(node) ||
  ts.isArrowFunction(node) ||
  ts.isMethodDeclaration(node) ||
  ts.isConstructorDeclaration(node);

export function enclosingFunction(node) {
  let at = node.parent;
  while (at !== undefined && !isFunction(at)) at = at.parent;
  return at;
}

export class Evaluator {
  #sources;
  #scopes = new Map();
  #calls = [];
  /** The parameters read without a value since the set was last replaced. */
  unbound = new Set();

  constructor(sources) {
    this.#sources = sources;
  }

  #known = new WeakMap();

  eval(node, env = NOTHING_GIVEN) {
    let known = this.#known.get(env);
    if (known === undefined) {
      known = new Map();
      this.#known.set(env, known);
    }
    let read = known.get(node);
    if (read === undefined) {
      // A value that is read while it is being worked out depends on itself.
      known.set(node, { value: [unk(node.getText().replace(/\s+/g, ' '))], unbound: [] });
      const outer = this.unbound;
      this.unbound = new Set();
      read = { value: this.#evaluate(node, env), unbound: this.unbound };
      this.unbound = outer;
      known.set(node, read);
    }
    for (const parameter of read.unbound) this.unbound.add(parameter);
    return read.value;
  }

  #evaluate(node, env) {
    if (ts.isStringLiteralLike(node)) return [str(node.text)];
    if (ts.isNumericLiteral(node)) return [lit(Number(node.text))];
    switch (node.kind) {
      case ts.SyntaxKind.TrueKeyword:
        return [lit(true)];
      case ts.SyntaxKind.FalseKeyword:
        return [lit(false)];
      case ts.SyntaxKind.NullKeyword:
        return [lit(null)];
      case ts.SyntaxKind.ThisKeyword:
        return [unk('this')];
    }
    if (
      ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isSatisfiesExpression(node) ||
      ts.isNonNullExpression(node) ||
      ts.isAwaitExpression(node)
    ) {
      return this.eval(node.expression, env);
    }
    if (ts.isTemplateExpression(node)) {
      return joined([
        literal(node.head.text),
        ...node.templateSpans.flatMap((span) => [
          embedded(this.eval(span.expression, env)),
          literal(span.literal.text),
        ]),
      ]);
    }
    if (ts.isIdentifier(node)) return this.#identifier(node, env);
    if (ts.isConditionalExpression(node)) {
      const [ifTrue, ifFalse] = this.#branches(node.condition, env);
      if (!ifTrue || !ifFalse) return this.eval(ifTrue ? node.whenTrue : node.whenFalse, env);
      const condition = conditionOf(node.condition);
      return branched([
        [condition, this.eval(node.whenTrue, env)],
        [`not (${condition})`, this.eval(node.whenFalse, env)],
      ]);
    }
    if (ts.isBinaryExpression(node)) return this.#binary(node, env);
    if (ts.isPrefixUnaryExpression(node)) {
      if (node.operator === ts.SyntaxKind.ExclamationToken) {
        const [ifTrue, ifFalse] = this.#branches(node.operand, env);
        return ifTrue && ifFalse ? [unk(node.getText())] : [lit(ifFalse)];
      }
      return [unk(node.getText())];
    }
    if (ts.isPropertyAccessExpression(node)) {
      return this.property(this.eval(node.expression, env), node.name.text);
    }
    if (ts.isElementAccessExpression(node)) return this.#element(node, env);
    if (ts.isObjectLiteralExpression(node)) return this.#object(node, env);
    if (ts.isArrayLiteralExpression(node)) {
      return [
        {
          k: 'arr',
          items: node.elements.flatMap((element) =>
            ts.isSpreadElement(element)
              ? this.items(this.eval(element.expression, env))
              : [this.eval(element, env)],
          ),
        },
      ];
    }
    if (isFunction(node)) return [{ k: 'fn', node, env }];
    if (ts.isCallExpression(node)) return this.#call(node, env);
    if (ts.isNewExpression(node)) {
      const args = (node.arguments ?? []).map((argument) => this.eval(argument, env));
      if (node.expression.getText() === 'Set' && args[0] !== undefined) return args[0];
      return [unk(`new ${node.expression.getText()}()`)];
    }
    return [unk(node.getText().replace(/\s+/g, ' '))];
  }

  /** The items a list value can hold; one unknown item for a list known only at run time. */
  items(value) {
    return value.flatMap((alt) => {
      if (alt.k === 'arr') return alt.items.map((item) => under(alt.when, item));
      if (alt.k === 'unk') return [[unk(`${alt.src}[]`)]];
      return [];
    });
  }

  property(value, name) {
    return union(
      ...value.map((alt) => {
        if (alt.k === 'unk') return [unk(alt.src === '' ? name : `${alt.src}.${name}`)];
        if (alt.k !== 'obj') return isUndefined(alt) ? UNDEFINED : [unk(`${nameOf(alt)}.${name}`)];
        const known = alt.props.get(name)?.() ?? [];
        const unknown = alt.rest.map((src) => unk(`${src}.${name}`));
        return under(
          alt.when,
          known.length + unknown.length === 0 ? UNDEFINED : [...known, ...unknown],
        );
      }),
    );
  }

  #branches(condition, env) {
    const truths = this.eval(condition, env).map((alt) => {
      if (alt.k === 'lit') return Boolean(alt.v);
      if (alt.k === 'unk') return undefined;
      return alt.k !== 'str' || alt.s !== '';
    });
    return [truths.some((truth) => truth !== false), truths.some((truth) => truth !== true)];
  }

  #binary(node, env) {
    const operator = node.operatorToken.kind;
    const left = () => this.eval(node.left, env);
    const right = () => this.eval(node.right, env);
    switch (operator) {
      case ts.SyntaxKind.PlusToken:
        return joined([embedded(left()), embedded(right())]);
      case ts.SyntaxKind.QuestionQuestionToken: {
        const given = left();
        const present = given.filter((alt) => !isUndefined(alt));
        return present.length === given.length && !present.some((alt) => alt.k === 'unk')
          ? present
          : branched([
              [`${conditionOf(node.left)} is given`, present],
              [`${conditionOf(node.left)} is not given`, right()],
            ]);
      }
      case ts.SyntaxKind.BarBarToken: {
        const [ifTrue, ifFalse] = this.#branches(node.left, env);
        const present = left().filter((alt) => !isUndefined(alt));
        if (!ifTrue || !ifFalse) return ifTrue ? present : right();
        return branched([
          [conditionOf(node.left), present],
          [`not (${conditionOf(node.left)})`, right()],
        ]);
      }
      case ts.SyntaxKind.AmpersandAmpersandToken: {
        const [ifTrue, ifFalse] = this.#branches(node.left, env);
        if (!ifTrue || !ifFalse) return ifTrue ? right() : [lit(false)];
        return branched([
          [conditionOf(node.left), right()],
          [`not (${conditionOf(node.left)})`, [lit(false)]],
        ]);
      }
      case ts.SyntaxKind.EqualsEqualsEqualsToken:
        return this.#equal(left(), right(), node, true);
      case ts.SyntaxKind.ExclamationEqualsEqualsToken:
        return this.#equal(left(), right(), node, false);
      default:
        return [unk(node.getText().replace(/\s+/g, ' '))];
    }
  }

  #equal(left, right, node, whenEqual) {
    const unknown = (alt) => alt.k === 'unk' || (alt.k === 'str' && alt.s.includes(OPEN));
    const same = (a, b) =>
      a.k === 'lit' && b.k === 'lit' ? a.v === b.v : a.k === 'str' && b.k === 'str' && a.s === b.s;
    if ([left, right].some((side) => side.every(isUndefined))) {
      const other = left.every(isUndefined) ? right : left;
      if (other.every(isUndefined)) return [lit(whenEqual)];
      if (!other.some((alt) => alt.k === 'unk' || isUndefined(alt))) return [lit(!whenEqual)];
    } else if (left.length === 1 && right.length === 1 && !unknown(left[0]) && !unknown(right[0])) {
      return [lit(same(left[0], right[0]) === whenEqual)];
    }
    return [unk(node.getText())];
  }

  #element(node, env) {
    const base = this.eval(node.expression, env);
    const index = this.eval(node.argumentExpression, env);
    if (index.length === 1 && index[0].k === 'str' && !index[0].s.includes(OPEN)) {
      return this.property(base, index[0].s);
    }
    return union(
      ...base.map((alt) => {
        if (alt.k === 'arr') {
          const at = index.length === 1 && index[0].k === 'lit' ? alt.items[index[0].v] : undefined;
          return under(alt.when, at ?? union(...alt.items));
        }
        if (alt.k === 'obj') {
          const key = conditionOf(node.argumentExpression);
          return under(
            alt.when,
            branched([...alt.props].map(([name, read]) => [`${key} is ${name}`, read()])),
          );
        }
        return [unk(`${nameOf(alt)}[${valueName(index)}]`)];
      }),
    );
  }

  #object(node, env) {
    const props = new Map();
    const rest = [];
    for (const member of node.properties) {
      if (ts.isSpreadAssignment(member)) {
        for (const alt of this.eval(member.expression, env)) {
          if (alt.k === 'unk') rest.push(alt.src);
          if (alt.k !== 'obj') continue;
          rest.push(...alt.rest);
          for (const [name, own] of alt.props) {
            const read = () => under(alt.when, own());
            const before = props.get(name);
            props.set(name, before === undefined ? read : () => union(before(), read()));
          }
        }
        continue;
      }
      if (member.name === undefined || ts.isComputedPropertyName(member.name)) continue;
      if (ts.isPropertyAssignment(member)) {
        props.set(member.name.text, () => this.eval(member.initializer, env));
      } else if (ts.isShorthandPropertyAssignment(member)) {
        props.set(member.name.text, () => this.#identifier(member.name, env));
      } else if (ts.isMethodDeclaration(member)) {
        props.set(member.name.text, () => [{ k: 'fn', node: member, env }]);
      }
    }
    return [{ k: 'obj', props, rest }];
  }

  #identifier(node, env) {
    if (node.text === 'undefined') return UNDEFINED;
    const declaration = this.declarationOf(node);
    return declaration === undefined ? [unk(node.text)] : this.#declared(declaration, env);
  }

  /** What an identifier stands for, found in the scopes around it and in the files they import from. */
  declarationOf(identifier) {
    const name = identifier.text;
    for (let at = identifier.parent; at !== undefined; at = at.parent) {
      const found = this.#scope(at)?.get(name);
      if (found !== undefined && found !== identifier.parent) return this.#sources.follow(found);
    }
    return undefined;
  }

  #scope(node) {
    if (this.#scopes.has(node)) return this.#scopes.get(node);
    let names;
    if (ts.isSourceFile(node)) names = this.#sources.topLevel(node);
    else if (ts.isBlock(node)) names = declarationsIn(node.statements);
    else if (ts.isCaseBlock(node))
      names = declarationsIn(node.clauses.flatMap((c) => [...c.statements]));
    else if (isFunction(node)) names = boundNames(node.parameters);
    else if (ts.isForOfStatement(node) || ts.isForStatement(node) || ts.isForInStatement(node)) {
      const list = node.initializer;
      names =
        list !== undefined && ts.isVariableDeclarationList(list)
          ? boundNames(list.declarations)
          : undefined;
    } else if (ts.isCatchClause(node) && node.variableDeclaration !== undefined) {
      names = boundNames([node.variableDeclaration]);
    }
    this.#scopes.set(node, names);
    return names;
  }

  #declared(declaration, env) {
    if (ts.isParameter(declaration)) {
      const given = env.get(declaration);
      if (given !== undefined) return given();
      this.unbound.add(declaration);
      return [unk(ts.isIdentifier(declaration.name) ? declaration.name.text : '')];
    }
    if (ts.isBindingElement(declaration)) return this.#destructured(declaration, env);
    if (ts.isVariableDeclaration(declaration)) return this.#variable(declaration, env);
    if (isFunction(declaration)) return [{ k: 'fn', node: declaration, env }];
    return [unk(declaration.name?.getText() ?? 'unknown')];
  }

  #destructured(element, env) {
    const pattern = element.parent;
    const owner = this.#declared(pattern.parent, env);
    let value;
    if (ts.isArrayBindingPattern(pattern)) {
      const at = pattern.elements.indexOf(element);
      value = union(
        ...owner.map((alt) =>
          alt.k === 'arr'
            ? under(alt.when, alt.items[at] ?? UNDEFINED)
            : [unk(`${nameOf(alt)}[${at}]`)],
        ),
      );
    } else if (element.dotDotDotToken !== undefined) {
      return owner;
    } else {
      value = this.property(owner, (element.propertyName ?? element.name).getText());
    }
    if (
      element.initializer === undefined ||
      !value.some((alt) => isUndefined(alt) || alt.k === 'unk')
    ) {
      return value;
    }
    return union(
      value.filter((alt) => !isUndefined(alt)),
      this.eval(element.initializer, env),
    );
  }

  #variable(declaration, env) {
    const list = declaration.parent;
    if (ts.isVariableDeclarationList(list) && ts.isForOfStatement(list.parent)) {
      return union(...this.items(this.eval(list.parent.expression, env)));
    }
    const initial =
      declaration.initializer === undefined ? [] : this.eval(declaration.initializer, env);
    if (!ts.isIdentifier(declaration.name)) return initial;
    if (ts.isCatchClause(list) || !ts.isVariableDeclarationList(list))
      return [unk(declaration.name.text)];
    if (this.#reading.has(declaration))
      return initial.length === 0 ? [unk(declaration.name.text)] : initial;
    this.#reading.add(declaration);
    try {
      return this.#changed(declaration, initial, env);
    } finally {
      this.#reading.delete(declaration);
    }
  }

  /** The variables whose value is being read, since `text = text + more` reads its own. */
  #reading = new Set();

  #changed(declaration, initial, env) {
    const changes = this.#changesTo(declaration);
    const assigned = changes.assigned.map((expression) => {
      const value = this.eval(expression, env);
      return hasAdvice(value) ? under(conditionsAround(expression, declaration), value) : value;
    });
    const pushed = changes.pushed.flatMap((argument) => {
      const items = ts.isSpreadElement(argument)
        ? this.items(this.eval(argument.expression, env))
        : [this.eval(argument, env)];
      return items.map((item) =>
        hasAdvice(item) ? under(conditionsAround(argument, declaration), item) : item,
      );
    });
    const value = union(initial, ...assigned);
    return pushed.length === 0 ? value : [{ k: 'arr', items: [...this.items(value), ...pushed] }];
  }

  #changes = new Map();

  /** What is assigned to a variable, or pushed onto the list it holds, after it is declared. */
  #changesTo(declaration) {
    let changes = this.#changes.get(declaration);
    if (changes !== undefined) return changes;
    changes = { assigned: [], pushed: [] };
    this.#changes.set(declaration, changes);
    const name = declaration.name.text;
    const isIt = (node) =>
      ts.isIdentifier(node) && node.text === name && this.declarationOf(node) === declaration;
    const visit = (node) => {
      if (
        ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        isIt(node.left)
      ) {
        changes.assigned.push(node.right);
      } else if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        (node.expression.name.text === 'push' || node.expression.name.text === 'unshift') &&
        isIt(node.expression.expression)
      ) {
        changes.pushed.push(...node.arguments);
      }
      ts.forEachChild(node, visit);
    };
    const scope = enclosingFunction(declaration);
    if (scope?.body !== undefined) visit(scope.body);
    return changes;
  }

  #call(node, env) {
    const args = node.arguments.map((argument) =>
      ts.isSpreadElement(argument) ? argument.expression : argument,
    );
    const callee = node.expression;
    const name = ts.isPropertyAccessExpression(callee) ? callee.name.text : callee.getText();
    if (PASS_THROUGH.has(name) && args.length === 1) return this.eval(args[0], env);
    if (name === 'ifDefined' && args.length === 2 && ts.isStringLiteralLike(args[0])) {
      const key = args[0].text;
      return [{ k: 'obj', props: new Map([[key, () => this.eval(args[1], env)]]), rest: [] }];
    }
    if (ts.isPropertyAccessExpression(callee)) {
      if (callee.expression.getText() === 'Object' && args.length === 1) {
        return this.#entries(name, this.eval(args[0], env));
      }
      const base = this.eval(callee.expression, env);
      const result = this.#method(base, name, args, env);
      if (result !== undefined) return result;
    }
    const given = args.map((argument) => () => this.eval(argument, env));
    if ((name === 'ok' || name === 'notOk') && args.length === 1) {
      const props = new Map([
        ['ok', () => [lit(name === 'ok')]],
        [name === 'ok' ? 'value' : 'failure', given[0]],
      ]);
      return [{ k: 'obj', props, rest: [] }];
    }
    const target = this.eval(callee, env);
    const opaque = target.some((alt) => alt.k === 'fn' && saysSomething(alt.node)) ? OPAQUE : '';
    const unknown = () => [
      unk(
        `${opaque}${valueName(target.filter((alt) => alt.k !== 'fn')) || callee.getText()}(${given.map((read) => valueName(read())).join(', ')})`,
      ),
    ];
    const results = target.map((alt) => (alt.k === 'fn' ? this.apply(alt, given) : undefined));
    if (results.length === 0 || results.some((result) => result === undefined)) return unknown();
    const value = union(...results);
    return value.every((alt) => alt.k === 'unk') ? unknown() : value;
  }

  /** What a function returns for these arguments, each a function that reads its value. Undefined when it can't be followed. */
  apply({ node, env }, args) {
    if (
      this.#calls.length >= MAX_CALL_DEPTH ||
      this.#calls.includes(node) ||
      node.body === undefined
    ) {
      return undefined;
    }
    this.#calls.push(node);
    try {
      const inner = this.bind(node, args, env);
      if (!ts.isBlock(node.body)) return this.eval(node.body, inner);
      const returned = [];
      this.#returns(node.body.statements, inner, returned);
      return returned.length === 0 ? undefined : union(...returned);
    } finally {
      this.#calls.pop();
    }
  }

  bind(fn, args, env = NOTHING_GIVEN) {
    const inner = new Map(env);
    fn.parameters.forEach((parameter, i) => {
      if (parameter.dotDotDotToken !== undefined) {
        inner.set(parameter, () => [{ k: 'arr', items: args.slice(i).map((read) => read()) }]);
        return;
      }
      const read = args[i] ?? (() => UNDEFINED);
      let value;
      inner.set(parameter, () => {
        if (value === undefined) {
          const given = read();
          value =
            parameter.initializer !== undefined && given.some(isUndefined)
              ? union(
                  given.filter((alt) => !isUndefined(alt)),
                  this.eval(parameter.initializer, inner),
                )
              : given;
        }
        return value;
      });
    });
    return inner;
  }

  /** Collects what the statements return, with the conditions it is returned under; true when they always return or throw. */
  #returns(statements, env, returned, when = []) {
    let conditions = when;
    for (const statement of statements) {
      const before = returned.length;
      if (this.#returnsIn(statement, env, returned, conditions)) return true;
      if (ts.isIfStatement(statement) && returned.length > before) {
        conditions = [...conditions, `not (${conditionOf(statement.expression)})`];
      }
    }
    return false;
  }

  #returnsIn(statement, env, returned, when) {
    if (ts.isReturnStatement(statement)) {
      const value =
        statement.expression === undefined ? UNDEFINED : this.eval(statement.expression, env);
      returned.push(hasAdvice(value) ? under(when, value) : value);
      return true;
    }
    if (ts.isThrowStatement(statement)) return true;
    if (ts.isBlock(statement)) return this.#returns(statement.statements, env, returned, when);
    if (ts.isIfStatement(statement)) {
      const [ifTrue, ifFalse] = this.#branches(statement.expression, env);
      const condition = conditionOf(statement.expression);
      const whenTrue = ifFalse ? [...when, condition] : when;
      const whenFalse = ifTrue ? [...when, `not (${condition})`] : when;
      const thenEnds = !ifTrue || this.#returnsIn(statement.thenStatement, env, returned, whenTrue);
      const elseEnds =
        !ifFalse ||
        (statement.elseStatement !== undefined &&
          this.#returnsIn(statement.elseStatement, env, returned, whenFalse));
      return thenEnds && elseEnds;
    }
    if (ts.isSwitchStatement(statement)) {
      const on = this.eval(statement.expression, env);
      const known =
        on.length === 1 && on[0].k === 'str' && !on[0].s.includes(OPEN) ? on[0].s : undefined;
      const clauses = statement.caseBlock.clauses;
      const start =
        known === undefined
          ? -1
          : clauses.findIndex(
              (c) =>
                ts.isCaseClause(c) &&
                ts.isStringLiteralLike(c.expression) &&
                c.expression.text === known,
            );
      if (start >= 0) {
        for (const clause of clauses.slice(start)) {
          if (this.#returns(clause.statements, env, returned, when)) return true;
        }
        return false;
      }
      // Cases without statements share those of the next one.
      let cases = [];
      const ends = clauses.map((clause) => {
        cases.push(ts.isCaseClause(clause) ? conditionOf(clause.expression) : 'anything else');
        if (clause.statements.length === 0) return false;
        const condition = `${conditionOf(statement.expression)} is ${cases.join(' or ')}`;
        cases = [];
        return this.#returns(clause.statements, env, returned, [...when, condition]);
      });
      return ends.at(-1) === true;
    }
    if (ts.isTryStatement(statement)) {
      const ends = this.#returns(statement.tryBlock.statements, env, returned, when);
      if (statement.catchClause !== undefined) {
        const caught = this.#returns(statement.catchClause.block.statements, env, returned, [
          ...when,
          'an error is caught',
        ]);
        return ends && caught;
      }
      return ends;
    }
    if (
      ts.isForOfStatement(statement) ||
      ts.isForStatement(statement) ||
      ts.isWhileStatement(statement)
    ) {
      this.#returnsIn(statement.statement, env, returned, when);
    }
    return false;
  }

  #entries(name, value) {
    if (name !== 'entries' && name !== 'values' && name !== 'keys')
      return [unk(`Object.${name}(${valueName(value)})`)];
    return value.map((alt) => {
      if (alt.k !== 'obj') return unk(`Object.${name}(${nameOf(alt)})`);
      const items = [...alt.props].map(([key, read]) => {
        if (name === 'keys') return [str(key)];
        return name === 'values' ? read() : [{ k: 'arr', items: [[str(key)], read()] }];
      });
      return { k: 'arr', items };
    });
  }

  #method(base, name, args, env) {
    const isList = base.every((alt) => alt.k === 'arr');
    const isUnknown = base.some((alt) => alt.k === 'unk');
    const each = (alt) => {
      const [callback] = args;
      if (callback === undefined) return undefined;
      const items = this.items([alt]);
      const functions = this.eval(callback, env).filter((f) => f.k === 'fn');
      if (functions.length === 0) return undefined;
      return items.map((item, i) =>
        union(
          ...functions.map(
            (f) =>
              this.apply(f, [() => item, () => [lit(i)]]) ?? [unk(`${valueName(item)}.${name}`)],
          ),
        ),
      );
    };
    if (name === 'map' || name === 'flatMap' || name === 'filter') {
      if (!isList && !isUnknown) return undefined;
      if (name === 'filter') return base;
      return base.map((alt) => {
        const results = each(alt);
        if (results === undefined) return unk(`${nameOf(alt)}.${name}`);
        return {
          k: 'arr',
          items:
            name === 'map'
              ? results
              : results.flatMap((result) =>
                  result.every((a) => a.k === 'arr' || a.k === 'unk')
                    ? this.items(result)
                    : [result],
                ),
        };
      });
    }
    if (isList) {
      if (name === 'join') {
        const separator = args[0] === undefined ? literal(',') : embedded(this.eval(args[0], env));
        return union(
          ...base.map((alt) => {
            const items = alt.items.filter((item) => !item.every(isUndefined)).map(embedded);
            return under(
              alt.when,
              joined(items.flatMap((item, i) => (i === 0 ? [item] : [separator, item]))),
            );
          }),
        );
      }
      if (['sort', 'toSorted', 'reverse', 'toReversed', 'slice'].includes(name)) return base;
      if (name === 'concat') {
        return [
          {
            k: 'arr',
            items: [...this.items(base), ...args.flatMap((a) => this.items(this.eval(a, env)))],
          },
        ];
      }
      if (name === 'flat') {
        return base.map((alt) => ({
          ...alt,
          items: alt.items
            .flatMap((item) => [...this.items(item), item.filter((a) => a.k !== 'arr')])
            .filter((item) => item.length > 0),
        }));
      }
      if (['at', 'find', 'pop', 'shift'].includes(name)) return union(...this.items(base));
      return undefined;
    }
    if (base.every((alt) => alt.k === 'str' || alt.k === 'unk' || isUndefined(alt))) {
      if (!base.every((alt) => alt.k === 'str')) {
        return ['replace', 'replaceAll', 'trim', 'trimEnd'].includes(name) ? base : undefined;
      }
      const given = args.map((argument) => this.eval(argument, env)[0]);
      const values = given.map((alt) =>
        alt?.k === 'str' ? alt.s : alt?.k === 'lit' ? alt.v : undefined,
      );
      if (
        ['toLowerCase', 'toUpperCase', 'trim', 'trimEnd', 'trimStart', 'charAt', 'slice'].includes(
          name,
        )
      ) {
        return union(base.map((alt) => changedText(alt, (text) => text[name](...values))));
      }
      if (name === 'replace' || name === 'replaceAll') {
        return values.length === 2 && values.every((value) => typeof value === 'string')
          ? union(base.map((alt) => changedText(alt, (text) => text[name](values[0], values[1]))))
          : base;
      }
    }
    return undefined;
  }
}

/** A text after a string method. What the method does to the marks of conditions isn't known, so the whole text gets one. */
function changedText(alt, change) {
  const { said, ...rest } = alt;
  const s = change(alt.s);
  return said === undefined
    ? { ...rest, s }
    : { ...rest, s, said: `⟦parts of this depend on conditions that the script can't show: ${s}⟧` };
}

/** The conditions a statement stands under, up to the function or block that declares the variable it changes. */
function conditionsAround(node, declaration) {
  const conditions = [];
  const end = declaration.parent.parent.parent;
  for (let at = node; at !== undefined && at !== end; at = at.parent) {
    const parent = at.parent;
    if (ts.isIfStatement(parent) && at !== parent.expression) {
      const condition = conditionOf(parent.expression);
      conditions.unshift(at === parent.thenStatement ? condition : `not (${condition})`);
    } else if (ts.isCaseClause(parent) && at !== parent.expression) {
      conditions.unshift(
        `${conditionOf(parent.parent.parent.expression)} is ${conditionOf(parent.expression)}`,
      );
    } else if (ts.isDefaultClause(parent)) conditions.unshift('no other case holds');
  }
  return conditions;
}

const saying = new Map();

/** Whether a function has a text of several words in it, so that a result that can't be followed can hide advice. */
function saysSomething(node) {
  let says = saying.get(node);
  if (says !== undefined) return says;
  const visit = (at) =>
    ((ts.isStringLiteralLike(at) ||
      ts.isTemplateHead(at) ||
      ts.isTemplateMiddle(at) ||
      ts.isTemplateTail(at)) &&
      (at.text.match(/[A-Za-z]{2,}/g) ?? []).length >= 3) ||
    (!ts.isThrowStatement(at) && !ts.isTypeNode(at) && ts.forEachChild(at, visit)) ||
    false;
  says = node.body !== undefined && visit(node.body);
  saying.set(node, says);
  return says;
}

function boundNames(declarations) {
  const names = new Map();
  const bind = (name, declaration) => {
    if (ts.isIdentifier(name)) names.set(name.text, declaration);
    else
      for (const element of name.elements)
        if (!ts.isOmittedExpression(element)) bind(element.name, element);
  };
  for (const declaration of declarations) bind(declaration.name, declaration);
  return names;
}

/** The texts a value can give as a whole, without the alternatives that are no text. */
export function textsOf(value) {
  return value
    .filter((alt) => alt.k === 'str' || alt.k === 'unk')
    .map((alt) => (alt.k === 'str' ? alt.s : `${OPEN}${alt.src}${CLOSE}`));
}
