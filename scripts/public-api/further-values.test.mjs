import { deepStrictEqual, match, strictEqual } from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fixtureCheck, names as namesOf, workFolder } from './compat-fixture.mjs';
import { splitValueSets } from './further-values.mjs';

const fixture = fixtureCheck(workFolder('api-further-values-tests'));

const names = (list) => namesOf(list).sort();

const entry = (type, status = 'input', owner = 'fixture-compat') => ({
  package: owner,
  type,
  status,
  reason: 'a test',
});
const causeIsInput = [entry('Explanation.cause')];

// `release` and `current` are the declarations of the two sides. `atTag` and `now` are the lists of
// sets of each.
const check = ({ release, current, twin, atTag = causeIsInput, now = atTag, ...options }) =>
  fixture('hidden-release', {
    release: 'hidden-release',
    declarations: { release, current, twin },
    valueSets: splitValueSets(atTag, now),
    ...options,
  });

const explanation = (causes, more = '') => `export interface Explanation {
  readonly text: string;
  readonly cause: ${causes};${more}
}
export declare function explain(): Explanation;
`;
const before = "'differs' | 'possibly-equivalent'";
const after = "'differs' | 'in-progress' | 'possibly-equivalent'";

const direction = (values, more) => `export type OrderByDirection = ${values};
export interface Order { readonly direction: OrderByDirection }
${more}
export {};
`;
const twoDirections = "'asc' | 'desc'";
const threeDirections = "'asc' | 'desc' | 'random'";
const orderIsInput = [entry('OrderByDirection')];
const directionIsInput = [...orderIsInput, entry('Direction', 'closed')];

describe('a further value of an input set', () => {
  it('is no break, and is named once with the comparisons it explains', () => {
    const result = check({ release: explanation(before), current: explanation(after) });
    deepStrictEqual(names(result.breaks), []);
    deepStrictEqual(result.problems, []);
    deepStrictEqual(result.furtherValues, [
      {
        package: 'fixture-compat',
        type: 'Explanation.cause',
        added: ['"in-progress"'],
        comparisonCount: 2,
      },
    ]);
  });

  it('is no break on a type alias, in arguments, results, arrays and promises', () => {
    const more = `export declare class Query<T = unknown> {
  #own;
  order(direction: OrderByDirection): Query<T>;
  readonly all: ReadonlyArray<OrderByDirection>;
  first(): Promise<OrderByDirection | undefined>;
  watch(seen: (direction: OrderByDirection) => void): void;
}`;
    const result = check({
      release: direction(twoDirections, more),
      current: direction(threeDirections, more),
      atTag: orderIsInput,
    });
    deepStrictEqual(names(result.breaks), []);
    deepStrictEqual(
      result.furtherValues.map(({ type, comparisonCount }) => [type, comparisonCount]),
      [['OrderByDirection', 4]],
    );
  });

  it('is no break on a property of the members of one kind', () => {
    const settlement = (outcomes) => `export type Settlement =
  | { readonly kind: 'commit'; readonly outcome: ${outcomes} }
  | { readonly kind: 'release'; readonly outcome: 'x' | 'y' };`;
    const result = check({
      release: settlement("'committed' | 'unknown'"),
      current: settlement("'committed' | 'unknown' | 'skipped'"),
      atTag: [entry('Settlement.commit.outcome')],
    });
    deepStrictEqual(names(result.breaks), []);
    strictEqual(result.furtherValues.length, 1);
  });

  it('counts for each of two sets that grow at once only the comparisons that hold it', () => {
    const sides = (directions, places) => `type Direction = ${directions};
type Nulls = ${places};
export interface Both { readonly direction: Direction; readonly nulls: Nulls }
export interface OnlyDirection { readonly direction: Direction }
export interface OnlyNulls { readonly nulls: Nulls }
export declare function label(labels: Record<Nulls, string>): void;
export {};
`;
    const release = sides(twoDirections, "'first' | 'last'");
    const current = sides(threeDirections, "'first' | 'last' | 'none'");
    const excused = ['. Both type', '. OnlyDirection type', '. OnlyNulls type'];
    deepStrictEqual(names(check({ release, current, atTag: [] }).breaks), [
      ...excused,
      '. label value',
    ]);

    const result = check({ release, current, atTag: [entry('Direction'), entry('Nulls')] });
    deepStrictEqual(names(result.breaks), ['. label value']);
    deepStrictEqual(
      result.furtherValues
        .map(({ type, comparisonCount }) => [type, comparisonCount])
        .sort(([one], [other]) => (one < other ? -1 : 1)),
      [
        ['Direction', 2],
        ['Nulls', 2],
      ],
    );
  });

  it('leaves the type undecided where another member of it is', () => {
    // A twin that differs in `text` stands in for a member that TypeScript cannot compare.
    const withText = (type, causes) => explanation(causes).replace('text: string', `text: ${type}`);
    const result = check({
      release: withText('string', before),
      twin: withText('number', before),
      current: withText('number', after),
    });
    deepStrictEqual(names(result.breaks), []);
    deepStrictEqual(names(result.undecided), ['. Explanation type', '. explain value']);
    deepStrictEqual(
      result.furtherValues.map(({ comparisonCount }) => comparisonCount),
      [1],
    );
  });

  it('leaves a record of its break as it is, and asks for no removal of an outdated one', () => {
    const sides = {
      release: explanation(before),
      current: explanation(after),
      apiText: `.: interface Explanation\n.: interface Explanation, readonly required property cause: ${after}\n`,
    };
    const { record } = check({ ...sides, atTag: [] }).breaks.find(
      ({ name }) => name === 'Explanation',
    );
    const recorded = { ...record, kind: 'allowed', reason: 'an input' };
    const applied = check({ ...sides, records: [recorded] });
    deepStrictEqual(
      applied.recorded.map(({ name }) => name),
      ['Explanation'],
    );
    const outdated = check({
      ...sides,
      records: [{ ...recorded, fingerprint: '0123456789abcdef' }],
    });
    for (const result of [applied, outdated]) {
      deepStrictEqual([names(result.breaks), result.problems], [[], []]);
    }
  });
});

describe('a further value of an input set that breaks somebody', () => {
  const breaks = (options) => names(check(options).breaks);

  it('fails where another type has become the set', () => {
    const sort = 'export interface Sort { readonly by: Direction }';
    deepStrictEqual(
      breaks({
        release: direction(twoDirections, `export type Direction = ${twoDirections};\n${sort}`),
        current: direction(threeDirections, `export type Direction = OrderByDirection;\n${sort}`),
        atTag: directionIsInput,
      }),
      ['. Direction type', '. Sort type'],
    );
  });

  it('fails where the last release already wrote a closed set with the input set', () => {
    for (const written of ['OrderByDirection', "OrderByDirection | 'none'"]) {
      const more = `export type Direction = ${written};`;
      deepStrictEqual(
        breaks({
          release: direction(twoDirections, more),
          current: direction(threeDirections, more),
          atTag: directionIsInput,
        }),
        ['. Direction type', '. Order type', '. OrderByDirection type'],
      );
    }
  });

  it('says why it is a break', () => {
    const more = 'export declare function label(labels: Record<OrderByDirection, string>): void;';
    const [broken] = check({
      release: direction(twoDirections, more),
      current: direction(threeDirections, more),
      atTag: orderIsInput,
    }).breaks;
    match(
      broken.note,
      /OrderByDirection gains "random"\) and is the only difference here, but .* in Record: the properties of a type change$/,
    );
  });

  /* biome-ignore-start lint/suspicious/noTemplateCurlyInString: these are template literal types */
  for (const [what, more] of [
    [
      'the branch is true or false',
      "type All<T> = [T] extends ['asc' | 'desc'] ? true : false;\nexport declare function label(): { readonly by: OrderByDirection; readonly known: All<OrderByDirection> };",
    ],
    [
      'the branch is one bigint or another',
      "type All<T> = [T] extends ['asc' | 'desc'] ? 1n : 2n;\nexport declare function label(): { readonly by: OrderByDirection; readonly known: All<OrderByDirection> };",
    ],
    [
      'users supply every value of a mapped type that waits for an argument',
      'type Held<T, K extends string> = { [P in keyof T]: Record<K, string> };\nexport declare function label<T extends object>(shape: T, held: Held<T, OrderByDirection>): void;',
    ],
    [
      'users supply every value of a conditional type that waits for an argument',
      'type Held<T, K extends string> = T extends object ? Record<K, string> : never;\nexport declare function label<T>(shape: T, held: Held<T, OrderByDirection>): void;',
    ],
    [
      'users supply every value of such a mapped type in a generic interface',
      'interface Shape<K extends string> { label<T extends object>(shape: T, held: { [P in keyof T]: Record<K, string> }): void }\nexport declare function label(): Shape<OrderByDirection>;',
    ],
    [
      'users supply every value of such a conditional type in a generic interface',
      'interface Shape<K extends string> { label<T>(shape: T, held: T extends object ? Record<K, string> : never): void }\nexport declare function label(): Shape<OrderByDirection>;',
    ],
    [
      'a condition holds an array of the set',
      'export declare function label<const T>(value: T): T extends readonly OrderByDirection[] ? { a: 1 } : { b: 1 };',
    ],
    [
      'a condition holds an object with the set',
      'export declare function label<const T>(value: T): T extends { readonly by: OrderByDirection } ? { a: 1 } : { b: 1 };',
    ],
    [
      'users supply every value, two generic types deep',
      'type Inner<T, K extends string> = { [P in keyof T]: Record<K, string> };\ntype Outer<T, K extends string> = T extends object ? Inner<T, K> : never;\nexport declare function label<T>(shape: T, held: Outer<T, OrderByDirection>): void;',
    ],
    [
      'the set picks a member by its name',
      'interface Names { asc: 1; desc: 2; [other: string]: number }\nexport declare function label(): { readonly by: OrderByDirection; readonly at: Names[OrderByDirection] };',
    ],
    [
      'a mapped type renames its keys by the set',
      "export declare function label(labels: { [P in 'x' as `${P}-${OrderByDirection}`]: string }): void;",
    ],
    [
      'an inferred part of the set decides the result',
      "type Last<T> = T extends { readonly direction: infer B } ? ([B] extends ['asc' | 'desc'] ? 'all' : 'more') : never;\nexport declare function label(): { readonly by: OrderByDirection; readonly last: Last<Order> };",
    ],
    [
      'the members are readonly in one branch only',
      "type Made<T> = [T] extends ['asc' | 'desc'] ? { on: string } : { readonly on: number };\nexport declare function label(): { readonly by: OrderByDirection; readonly made: Pick<Made<OrderByDirection>, 'on'> };",
    ],
    [
      'a type parameter stands for the set by default',
      'interface Box<K extends string = OrderByDirection> { readonly all: Record<K, string> }\nexport declare function label(box: Box): void;',
    ],
    [
      'an interface extends a type with a key for each value',
      'interface Labels extends Record<OrderByDirection, string> { readonly more: string }\nexport declare function label(labels: Labels): void;',
    ],
    [
      'a container of the library holds such a type',
      'export declare function label(labels: Promise<ReadonlyMap<string, Record<OrderByDirection, string>>>): void;',
    ],
    [
      'a type guard names what the set leaves',
      "export declare function label(value: unknown): value is { readonly by: Exclude<OrderByDirection, 'asc'> };",
    ],
    [
      'a recursive type waits for an argument at each level',
      'type Deep<T, K extends string> = T extends object ? { readonly [P in keyof T]: Deep<T[P], K> } : Record<K, string>;\nexport declare function label<T>(shape: T, held: Deep<T, OrderByDirection>): void;',
    ],
    [
      'users supply every value',
      'export declare function label(labels: Record<OrderByDirection, string>): void;',
    ],
    [
      'users supply every value, through a generic type of ours',
      'type Each<K extends string> = { [P in K]: { readonly of: P } };\nexport declare function label(labels: Each<OrderByDirection>): void;',
    ],
    [
      'a conditional type takes another branch',
      "type Known<T> = [T] extends ['asc' | 'desc'] ? { readonly known: true } : { readonly other: true };\nexport declare function label(): Known<OrderByDirection>;",
    ],
    [
      'a distributive conditional type gains a result',
      "type Known<T> = T extends 'asc' ? { a: 1 } : T extends 'desc' ? { b: 1 } : { c: 1 };\nexport declare function label(): Known<OrderByDirection>;",
    ],
    [
      'another union is made from the set',
      'export declare function label(): `by-${OrderByDirection}`;',
    ],
    [
      'a part of the set gains it',
      "export declare function label(): Exclude<OrderByDirection, 'asc'>;",
    ],
    [
      'the set is the default of a type parameter that makes keys',
      'export declare function label<K extends string = OrderByDirection>(): { readonly by: OrderByDirection; take(labels: Record<K, string>): void };',
    ],
    [
      'the set bounds a type parameter that makes keys',
      'export declare function label<K extends OrderByDirection>(): { readonly by: OrderByDirection; take(labels: Record<K, string>): void };',
    ],
    [
      'a type parameter is bound by a type with a key for each value',
      'interface Shape<K extends string> { label<T extends { readonly [P in K]: string }>(value: T): void }\nexport declare function label(): Shape<OrderByDirection>;',
    ],
    [
      'a base class holds such a type',
      'declare class Base<K extends string> { label<T extends object>(shape: T, held: { [P in keyof T]: Record<K, string> }): void }\ndeclare class Sub extends Base<OrderByDirection> { readonly more: 1 }\nexport declare function label(): Sub;',
    ],
    [
      'NoInfer wraps such a type',
      'export declare function label<T>(shape: T, held: NoInfer<{ [P in keyof T]: Record<OrderByDirection, string> }>): void;',
    ],
    [
      'Omit leaves out the keys of the set',
      'export declare function label<const T extends object>(shape: T): Omit<T, OrderByDirection>;',
    ],
    [
      'a tuple holds each value once',
      'type Each<U, V = U> = [U] extends [never] ? [] : U extends V ? [U, ...Each<Exclude<V, U>>] : never;\nexport declare function label(all: Each<OrderByDirection>): void;',
    ],
    [
      'an intersection is made from the set',
      'type All<U> = (U extends string ? (value: { [P in U]: 1 }) => void : never) extends (value: infer X) => void ? X : never;\nexport declare function label(all: All<OrderByDirection>): void;',
    ],
    [
      'the type of this decides a condition',
      "declare class Query { readonly by: OrderByDirection; known(value: this extends { by: 'asc' | 'desc' } ? 1 : 2): void }\nexport declare function label(): Query;",
    ],
    [
      'another set holds the set',
      "export declare function label(): { readonly by: OrderByDirection | 'none' };",
    ],
  ]) {
    /* biome-ignore-end lint/suspicious/noTemplateCurlyInString: these are template literal types */
    it(`fails where ${what}`, () => {
      deepStrictEqual(
        breaks({
          release: direction(twoDirections, more),
          current: direction(threeDirections, more),
          atTag: orderIsInput,
        }),
        ['. label value'],
      );
    });
  }
});

describe('a further value in a type that the comparison cannot tell apart', () => {
  const bound =
    'export declare function label<const T>(value: T): T extends readonly (infer U extends OrderByDirection)[] ? { a: U } : { b: 1 };';

  it('reports only the set where the set bounds an inferred type, and nothing for an input set', () => {
    const labelled = (atTag) =>
      names(
        check({
          release: direction(twoDirections, bound),
          current: direction(threeDirections, bound),
          atTag,
        }).breaks,
      );
    deepStrictEqual(labelled([]), ['. Order type', '. OrderByDirection type']);
    deepStrictEqual(labelled(orderIsInput), []);
  });
});

describe('a further value in a generic export', () => {
  const held = 'T extends object ? Record<OrderByDirection, string> : string';
  for (const [what, more, broken] of [
    [
      'type alias',
      `export type Shape<T> = { readonly by: OrderByDirection; readonly held: (labels: ${held}) => void };`,
      ['. Shape type'],
    ],
    [
      'type alias, in what users receive',
      `export type Shape<T> = { readonly by: OrderByDirection; readonly held: ${held} };`,
      ['. Shape type'],
    ],
    [
      'type alias that uses another one',
      `type Held<T> = { readonly held: (labels: ${held}) => void };\nexport type Shape<T> = Held<T> & { readonly by: OrderByDirection };`,
      ['. Shape type'],
    ],
    [
      'type alias whose parameter has the set as its default',
      'export type Shape<T, K extends string = OrderByDirection> = { readonly by: OrderByDirection; readonly held: (labels: T extends object ? Record<K, string> : string) => void };',
      ['. Shape type'],
    ],
    [
      'interface',
      `export interface Shape<T> { readonly by: OrderByDirection; readonly held: (labels: ${held}) => void }`,
      ['. Shape type'],
    ],
    [
      'class',
      `export declare class Shape<T> { readonly by: OrderByDirection; readonly held: (labels: ${held}) => void }`,
      ['. Shape type', '. Shape value'],
    ],
    [
      'class, in its constructor and an abstract member',
      `export declare abstract class Shape<T> { constructor(by: (by: OrderByDirection) => void, labels: ${held}); abstract readonly held: (by: OrderByDirection, labels: ${held}) => void }`,
      ['. Shape abstract', '. Shape constructor', '. Shape value'],
    ],
    [
      'function, through an alias of its own',
      `type Held<T> = { readonly by: OrderByDirection; readonly held: (labels: ${held}) => void };\nexport declare function shape<T>(value: T): Held<T>;`,
      ['. shape value'],
    ],
  ]) {
    it(`fails where users supply every value for some type arguments of a ${what}`, () => {
      deepStrictEqual(
        names(
          check({
            release: direction(twoDirections, more),
            current: direction(threeDirections, more),
            atTag: orderIsInput,
          }).breaks,
        ),
        broken,
      );
    });
  }

  it('is no break where every type argument keeps the set as it is', () => {
    const more = `export type Shape<T> = { readonly by: OrderByDirection; readonly held: T extends object ? { readonly of: T } : string };
export interface Box<T> { readonly value: T; map<U>(change: (value: T) => U): Box<U> }
export declare function label<T>(given: { by?: OrderByDirection; on(by: OrderByDirection): void }, value: T): Promise<Box<OrderByDirection | undefined>>;`;
    deepStrictEqual(
      names(
        check({
          release: direction(twoDirections, more),
          current: direction(threeDirections, more),
          atTag: orderIsInput,
        }).breaks,
      ),
      [],
    );
  });
});

describe('a further value that changes a set that is no input', () => {
  const sort = (written, name = 'Sort.by') => ({
    release: direction(twoDirections, written),
    current: direction(threeDirections, written),
    atTag: [entry('OrderByDirection'), entry(name, 'closed')],
  });
  const all = ['. Order type', '. OrderByDirection type', '. Sort type'];

  for (const [what, written, name] of [
    [
      'a property that each member of a union has',
      'export type Sort = { readonly on: 1; readonly by: OrderByDirection } | { readonly on: 2; readonly by: OrderByDirection };',
    ],
    [
      'the property that tells the members of a union apart',
      "export type Sort = { readonly by: OrderByDirection; readonly a: string } | { readonly by: 'none'; readonly b: string };",
    ],
    [
      'a property of the members of one kind, named types among them',
      "interface Kept { readonly kind: 'kept'; readonly by: OrderByDirection }\nexport type Sort = Kept | { readonly kind: 'gone' };",
      'Sort.kept.by',
    ],
    [
      'a property that an interface inherits',
      'interface Base { readonly by: OrderByDirection }\nexport interface Sort extends Base { readonly a: string }',
    ],
  ]) {
    it(`fails for ${what}`, () => {
      const result = check(sort(written, name));
      deepStrictEqual([names(result.breaks), result.problems], [all, []]);
    });
  }

  it('names the other set in each break', () => {
    const { breaks } = check(
      sort('export interface Sort { readonly by: OrderByDirection }', 'Sort.by'),
    );
    deepStrictEqual(names(breaks), all);
    for (const each of breaks) match(each.note, /also changes fixture-compat: Sort\.by, /);
  });

  it('names a set of the last release that it cannot read, and excuses nothing', () => {
    const result = check(
      sort('export interface Sort { readonly by: OrderByDirection }', 'Sort.to'),
    );
    deepStrictEqual(names(result.breaks), all);
    match(
      result.problems[0],
      /cannot find the values of these other sets .*: fixture-compat: Sort\.to$/,
    );
  });
});

describe('a further value that the lists do not allow', () => {
  const release = explanation(before);
  const current = explanation(after);
  const all = ['. Explanation type', '. explain value'];

  for (const [what, atTag, now] of [
    ['a closed set', [entry('Explanation.cause', 'closed')]],
    ['a type parameter', [entry('Explanation.cause', 'type-parameter')]],
    ['a set that is not listed', []],
    [
      'a set that became an input after the release',
      [entry('Explanation.cause', 'closed')],
      causeIsInput,
    ],
    ['a set that was not listed at the release', [], causeIsInput],
    ['a set that is no input any more', causeIsInput, [entry('Explanation.cause', 'closed')]],
    ['a set listed twice', [...causeIsInput, entry('Explanation.cause', 'closed')]],
    ['a set of another package', [entry('Explanation.cause', 'input', 'another-package')]],
    ['an entry that matches nothing', [entry('Explanation.reason'), entry('Gone')]],
    ['an entry for the whole type', [entry('Explanation')]],
  ]) {
    it(`fails for ${what}`, () => {
      const result = check({ release, current, atTag, now });
      deepStrictEqual(names(result.breaks), all);
      deepStrictEqual(result.furtherValues, []);
    });
  }

  it('fails for an entry that matches several types', () => {
    const twice = (text) => `${text}declare namespace inner {
  interface Explanation { readonly cause: 'x' | 'y' }
}
export type Other = inner.Explanation;
`;
    deepStrictEqual(names(check({ release: twice(release), current: twice(current) }).breaks), all);
  });
});

describe('a further value of an input set beside another change', () => {
  const brokenBy = (release, current) => check({ release, current }).breaks;

  it('fails for a removed value', () => {
    const accepts = (causes) =>
      `${explanation(causes)}export declare function accept(given: Explanation): void;\n`;
    deepStrictEqual(names(brokenBy(accepts(before), accepts("'differs' | 'in-progress'"))), [
      '. Explanation type',
      '. accept value',
      '. explain value',
    ]);
    deepStrictEqual(names(brokenBy(accepts(before), accepts("'differs'"))), ['. accept value']);
  });

  it('fails for a renamed value', () => {
    deepStrictEqual(
      names(brokenBy(explanation(before), explanation("'differs' | 'perhaps-equivalent'"))),
      ['. Explanation type', '. explain value'],
    );
  });

  it('fails for a change in the same type, and names that change', () => {
    const found = brokenBy(
      explanation(before, '\n  readonly count: number;'),
      explanation(after, '\n  readonly count: string;'),
    );
    deepStrictEqual(names(found), ['. Explanation type', '. explain value']);
    for (const each of found) match(each.message, /'string' is not assignable to type 'number'/);
  });

  it('fails for a change in another member of the same export', () => {
    const more = (type) =>
      `export declare class Client {\n  explain(): Explanation;\n  run(text: ${type}): void;\n}\n`;
    deepStrictEqual(
      names(
        brokenBy(
          `${explanation(before)}${more('string | number')}`,
          `${explanation(after)}${more('string')}`,
        ),
      ),
      ['. Client type', '. Client value'],
    );
  });

  it('fails for a value that can only be imported as a type now', () => {
    const current = explanation(after).replace('export declare function', 'declare function');
    const [broken, ...others] = brokenBy(
      explanation(before),
      `${current}export type { explain };\n`,
    );
    deepStrictEqual(names([broken, ...others]), ['. explain value']);
    match(broken.message, /^Property 'explain' does not exist/);
  });

  it('fails for a further abstract member', () => {
    const more = (members) =>
      `export declare abstract class Reader { abstract readonly read: (given: Explanation) => void; ${members} }\n`;
    const [broken, ...others] = brokenBy(
      `${explanation(before)}${more('')}`,
      `${explanation(after)}${more('abstract close(): void;')}`,
    );
    deepStrictEqual(names([broken, ...others]), ['. Reader abstract']);
    match(broken.message, /does not implement inherited abstract member/);
  });

  it('fails for a change in another export, and only there', () => {
    const more = (type) => `export declare function run(text: ${type}): void;\n`;
    const result = check({
      release: `${explanation(before)}${more('string | number')}`,
      current: `${explanation(after)}${more('string')}`,
    });
    deepStrictEqual(names(result.breaks), ['. run value']);
    deepStrictEqual(
      result.furtherValues.map(({ comparisonCount }) => comparisonCount),
      [2],
    );
  });

  it('fails when no time is left to compare again', () => {
    deepStrictEqual(
      names(
        check({ release: explanation(before), current: explanation(after), budgetMs: 0 }).breaks,
      ),
      ['. Explanation type', '. explain value'],
    );
  });
});
