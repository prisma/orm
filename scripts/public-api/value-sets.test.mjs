import { deepStrictEqual, match, strictEqual } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import {
  checkValueSets,
  DECLARATIONS_FILE,
  findValueSets,
  readDeclarations,
  readPublishedLists,
} from './value-sets.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const api = (...lines) => `# header\n${lines.join('\n')}\n`;

const PACKAGE = '@prisma/orm-example';

describe('findValueSets', () => {
  it('finds a union of string literals once, with every path that exports it', () => {
    const sets = findValueSets(
      api(
        "./a: type Code = 'A' | 'B'",
        "./b: type Code = 'A' | 'B'",
        "./b: type Single = 'only'",
        "./b: type Wide = '*' | string",
      ),
    );
    deepStrictEqual(sets, [
      { name: 'Code', shape: 'literals', open: false, paths: ['./a', './b'] },
    ]);
  });

  it('reads a member that names another union, exported or not, as its values', () => {
    const sets = findValueSets(
      api(
        "(not exported) type Inner = 'a' | 'b'",
        "./a: type Outer = 'c' | Inner",
        "./a: type Count = 'count'",
        "./a: type Fn = Count | 'sum'",
        './a: type Numbers = -1 | 1',
      ),
    );
    deepStrictEqual(
      sets.map(({ name }) => name),
      ['Fn', 'Inner', 'Numbers', 'Outer'],
    );
  });

  it('reads the values of a constant a type is derived from', () => {
    const sets = findValueSets(
      api(
        '(not exported) const TRAITS: readonly ["equality", "order"]',
        './a: const Levels: { readonly Low: "low"; readonly High: "high"; }',
        './a: type Trait = (typeof TRAITS)[number]',
        './a: type Level = (typeof Levels)[keyof typeof Levels]',
        '(not exported) const SHAPES: readonly [Shape, Shape]',
        './a: type NotLiterals = (typeof SHAPES)[number]',
      ),
    );
    deepStrictEqual(
      sets.map(({ name }) => name),
      ['Level', 'Trait'],
    );
  });

  it('reads a union with a catch-all member as open', () => {
    const sets = findValueSets(
      api(
        "./a: type Code = 'A' | 'B' | (string & {})",
        "./a: type Prefixed = 'M.A' | 'M.B' | (`M.${string}` & {})",
        './a: type Version = (number & {}) | 15 | 16',
      ),
    );
    deepStrictEqual(
      sets.map(({ name, open }) => [name, open]),
      [
        ['Code', true],
        ['Prefixed', true],
        ['Version', true],
      ],
    );
  });

  it('finds a union of literals written on a property, once per type', () => {
    const sets = findValueSets(
      api(
        "./a: interface Failure, readonly required property code: 'A' | 'B'",
        "./b: interface Failure, readonly required property code: 'A' | 'B'",
        "./a: interface Failure, readonly optional property hint?: 'x' | 'y' | undefined",
        "./a: class Call, readonly required property kind: 'drop' | (string & {})",
        "./a: interface Failure, readonly required property name: 'only'",
        './a: interface Failure, readonly required property mixed: Node | Other',
        "(not exported) interface Hidden, readonly required property code: 'A' | 'B'",
      ),
    );
    deepStrictEqual(sets, [
      { name: 'Call.kind', shape: 'literals', open: true, paths: ['./a'] },
      { name: 'Failure.code', shape: 'literals', open: false, paths: ['./a', './b'] },
      { name: 'Failure.hint', shape: 'literals', open: false, paths: ['./a'] },
      { name: 'Hidden.code', shape: 'literals', open: false, paths: ['(not exported)'] },
    ]);
  });

  it('finds a union of declarations told apart by kind, and its open form', () => {
    const lines = [
      './a: interface Sel, readonly required property kind: "select"',
      './a: interface Ins, readonly required property kind: "insert"',
      './a: interface Plain, readonly required property name: string',
      './a: type Node = Ins | Sel',
      './a: type OpenNode = Ins | Sel | { readonly kind: FutureCase; }',
      './a: type NotCases = Plain | Sel',
    ];
    deepStrictEqual(findValueSets(api(...lines)), [
      { name: 'Node', shape: 'objects', open: false, paths: ['./a'] },
      { name: 'OpenNode', shape: 'objects', open: true, paths: ['./a'] },
    ]);
  });

  it('reads NonExhaustive as the union with its catch-all member', () => {
    const sets = findValueSets(
      api(
        'type NonExhaustive<U, K extends keyof U = never, Shared extends keyof U = keyof U> = [K] extends [never] ? U | (string & {}) : U | FutureMember<U, K, Shared>',
        './a: interface Sel, readonly required property kind: "select"',
        './a: interface Ins, readonly required property kind: "insert"',
        "./a: type Code = NonExhaustive<'A' | 'B'>",
        "./a: type Node = NonExhaustive<Ins | Sel, 'kind'>",
        "./a: type Setting = NonExhaustive<{ readonly setting: 'a'; readonly declared: string; } | { readonly setting: 'b'; readonly declared: number; }, 'setting'>",
        "./a: interface Failure, readonly required property reason: NonExhaustive<'x' | 'y'>",
        "./a: type Statement = NonExhaustive<NonExhaustive<{ readonly kind: 'rename'; readonly entity: 'model'; } | { readonly kind: 'rename'; readonly entity: 'field'; }, 'entity', 'kind'> | { readonly kind: 'convert'; readonly entity: 'field'; }, 'kind', 'entity'>",
        "./a: type Closed = { readonly kind: 'a'; } | { readonly kind: 'b'; }",
      ),
    );
    deepStrictEqual(
      sets.map(({ name, open }) => [name, open]),
      [
        ['Closed', false],
        ['Code', true],
        ['Failure.reason', true],
        ['Node', true],
        ['Setting.setting', true],
        ['Statement', true],
        ['Statement.rename.entity', true],
      ],
    );
  });

  it('no longer reads the sentinel string the catch-all member used to carry', () => {
    const sets = findValueSets(
      api(
        "./a: type Old = { readonly kind: 'a'; } | { readonly kind: 'b'; } | { readonly kind: '%future added value'; }",
      ),
    );
    deepStrictEqual(
      sets.map(({ name, open }) => [name, open]),
      [['Old', false]],
    );
  });

  it('gives the member for a later value the properties the members share, or those named', () => {
    const sets = findValueSets(
      api(
        "./a: type Shared = NonExhaustive<{ readonly ok: false; readonly reason: 'nul'; readonly offset: number; } | { readonly ok: false; readonly reason: 'big'; readonly offset: number; readonly limit: number; }, 'reason'>",
        "./a: type Named = NonExhaustive<{ readonly kind: 'gone'; readonly cause: 'a' | 'b'; } | { readonly kind: 'moved'; readonly cause: 'a' | 'b'; }, 'kind', never>",
      ),
    );
    deepStrictEqual(
      sets.map(({ name, open }) => [name, open]),
      [
        ['Named', true],
        ['Named.gone.cause', false],
        ['Named.moved.cause', false],
        ['Shared.reason', true],
      ],
    );
  });

  it('reads a union told apart by a second property as open when that property is FutureCase', () => {
    const sets = findValueSets(
      api(
        "./a: type Rename = { readonly kind: 'rename'; readonly entity: 'model'; } | { readonly kind: 'rename'; readonly entity: 'field'; }",
        "./a: type OpenRename = { readonly kind: 'rename'; readonly entity: 'model'; } | { readonly kind: 'rename'; readonly entity: 'field'; } | { readonly kind: 'rename'; readonly entity: FutureCase; }",
      ),
    );
    deepStrictEqual(
      sets.map(({ name, open }) => [name, open]),
      [
        ['OpenRename', true],
        ['OpenRename.rename.entity', true],
        ['Rename', false],
        ['Rename.rename.entity', false],
      ],
    );
  });

  it('reads a union of several kinds as closed when only a second property is FutureCase', () => {
    const sets = findValueSets(
      api(
        "./a: type Statement = { readonly kind: 'rename'; readonly entity: 'model'; } | { readonly kind: 'rename'; readonly entity: FutureCase; } | { readonly kind: 'convert'; readonly entity: 'field'; }",
        "./a: type TwoKinds = { readonly kind: 'a'; readonly entity: 'x'; } | { readonly kind: 'b'; readonly entity: FutureCase; }",
        "./a: type OpenStatement = { readonly kind: 'rename'; readonly entity: 'model'; } | { readonly kind: 'rename'; readonly entity: FutureCase; } | { readonly kind: 'convert'; readonly entity: 'field'; } | { readonly kind: FutureCase; readonly entity: string; }",
      ),
    );
    deepStrictEqual(
      sets.map(({ name, open }) => [name, open]),
      [
        ['OpenStatement', true],
        ['OpenStatement.rename.entity', true],
        ['Statement', false],
        ['Statement.rename.entity', true],
        ['TwoKinds', false],
      ],
    );
  });

  it('reads the properties of a named kind that shares its member with FutureCase', () => {
    const sets = findValueSets(
      api(
        "./a: type Mixed = { readonly kind: 'known' | FutureCase; readonly reason: 'a' | 'b'; } | { readonly kind: 'other'; }",
      ),
    );
    deepStrictEqual(
      sets.map(({ name, open }) => [name, open]),
      [
        ['Mixed', true],
        ['Mixed.known.reason', false],
      ],
    );
  });

  it('finds a union of object types written inline, and its open form with shared members', () => {
    const sets = findValueSets(
      api(
        "./a: type Refusal = { readonly kind: 'a'; readonly reason: string; } | { readonly kind: 'b'; }",
        "./a: type OpenRefusal = { readonly kind: 'a'; } | { readonly kind: FutureCase; readonly reason: string; }",
        './a: type Shapes = { readonly size: number; } | { readonly kind: "b"; }',
      ),
    );
    deepStrictEqual(
      sets.map(({ name, shape, open }) => [name, shape, open]),
      [
        ['OpenRefusal', 'objects', true],
        ['Refusal', 'objects', false],
      ],
    );
  });

  it('reads a generic alias, a generic member and the keys of a constant', () => {
    const sets = findValueSets(
      api(
        "./a: type Refusal<Key extends string = 'x'> = { readonly kind: 'a'; readonly key: Key; } | { readonly kind: 'b'; }",
        './a: type Wrapped = Refusal<string> | { readonly kind: "c"; }',
        './a: const aliases: { readonly uuid: Alias; readonly cuid: Alias; }',
        './a: type AliasName = keyof typeof aliases',
      ),
    );
    deepStrictEqual(
      sets.map(({ name }) => name),
      ['AliasName', 'Refusal', 'Wrapped'],
    );
  });

  it('reads a kind written as a union, a member written as an intersection, and drops null', () => {
    const sets = findValueSets(
      api(
        "./a: type Token = { readonly kind: 'word' | 'symbol'; readonly text: string; } | { readonly kind: 'comment'; }",
        "./a: type Naming = ({ readonly kind: 'wire'; } & WireName) | { readonly kind: 'exact'; }",
        "./a: type Status = 'applied' | 'pending' | null",
      ),
    );
    deepStrictEqual(
      sets.map(({ name, shape }) => [name, shape]),
      [
        ['Naming', 'objects'],
        ['Status', 'literals'],
        ['Token', 'objects'],
      ],
    );
  });

  it('counts a template only with an unbounded placeholder as a catch-all, and a finite one as a value', () => {
    const sets = findValueSets(
      api(
        "./a: type Finite = 'A' | 'B' | (`C` & {})",
        "./a: type Prefixed = 'M.A' | 'M.B' | (`M.${string}` & {})",
      ),
    );
    deepStrictEqual(
      sets.map(({ name, open }) => [name, open]),
      [
        ['Finite', false],
        ['Prefixed', true],
      ],
    );
  });

  it('reads a kind that is a template with fixed text, through a type parameter, as a discriminator', () => {
    const sets = findValueSets(
      api(
        '(not exported) type ClientKind = `${string}-${string}`',
        './a: interface Client<K extends ClientKind = ClientKind>',
        './a: interface Client, readonly required property kind: K',
        './a: interface Statement, readonly required property kind: "statement"',
        './a: interface Block, readonly required property kind: string',
        './a: type Activity = Client | Statement',
        './a: type Entry = Block | Statement',
      ),
    );
    deepStrictEqual(
      sets.map(({ name, open }) => [name, open]),
      [['Activity', false]],
    );
  });

  it('reads a kind written directly as a template on a declaration as a discriminator', () => {
    const sets = findValueSets(
      api(
        './a: interface Prefixed, readonly required property kind: `x-${string}`',
        './a: interface Finite, readonly required property kind: `y`',
        './a: interface Statement, readonly required property kind: "statement"',
        './a: type WithPrefixed = Prefixed | Statement',
        './a: type WithFinite = Finite | Statement',
      ),
    );
    deepStrictEqual(
      sets.map(({ name, open }) => [name, open]),
      [
        ['WithFinite', false],
        ['WithPrefixed', false],
      ],
    );
  });

  it('reads the kinds of named declarations, FutureCase among them', () => {
    const sets = findValueSets(
      api(
        './a: interface Sel, readonly required property kind: "select"',
        './a: interface Later, readonly required property kind: FutureCase',
        './a: interface Loose, readonly required property kind: string',
        './a: type Open = Later | Sel',
        './a: type NotCases = Loose | Sel',
      ),
    );
    deepStrictEqual(
      sets.map(({ name, open }) => [name, open]),
      [['Open', true]],
    );
  });

  it('skips a constant whose type lists no values', () => {
    deepStrictEqual(
      findValueSets(
        api('./a: const VALUES: readonly string[]', './a: type Value = (typeof VALUES)[number]'),
      ),
      [],
    );
  });

  it('finds a union written on a property of an alias that is an object type or an intersection', () => {
    const sets = findValueSets(
      api(
        "./a: type Ended = { readonly kind: 'statement'; readonly outcome: 'ok' | 'failed'; readonly ms: number; } & ({ readonly returns: 'rows'; } | { readonly returns: 'stats'; })",
        "./a: type Open = { readonly source: 'driver' | (string & {}); }",
      ),
    );
    deepStrictEqual(
      sets.map(({ name, open }) => [name, open]),
      [
        ['Ended.outcome', false],
        ['Open.source', true],
      ],
    );
  });

  it('finds a union whose branches share a member union', () => {
    const sets = findValueSets(
      api(
        "(not exported) type Inner = 'a' | 'b'",
        "(not exported) type Left = 'c' | Inner",
        "(not exported) type Right = 'd' | Inner",
        './a: type Outer = Left | Right',
      ),
    );
    deepStrictEqual(
      sets.map(({ name }) => name),
      ['Inner', 'Left', 'Outer', 'Right'],
    );
  });

  it('finds a set on a type that is not exported', () => {
    const sets = findValueSets(
      api(
        "(not exported) type Hidden = 'a' | 'b'",
        "(not exported) interface Row, readonly required property state: 'x' | 'y'",
      ),
    );
    deepStrictEqual(sets, [
      { name: 'Hidden', shape: 'literals', open: false, paths: ['(not exported)'] },
      { name: 'Row.state', shape: 'literals', open: false, paths: ['(not exported)'] },
    ]);
  });

  it('finds a set on a property of one member of a union, named by its kind', () => {
    const sets = findValueSets(
      api(
        "./a: type Position = { readonly kind: 'current'; } | { readonly kind: 'unreachable'; readonly reason: 'laterMajor' | 'unknownContract'; readonly at: string; }",
        "./a: type OpenPosition = { readonly kind: 'gone'; readonly reason: 'a' | (string & {}); } | { readonly kind: FutureCase; readonly reason: 'x' | 'y'; }",
      ),
    );
    deepStrictEqual(
      sets.map(({ name, open }) => [name, open]),
      [
        ['OpenPosition', true],
        ['OpenPosition.gone.reason', true],
        ['Position', false],
        ['Position.unreachable.reason', false],
      ],
    );
  });

  it('reads the values of every member of one kind under one entry for a property', () => {
    const sets = findValueSets(
      api(
        "./a: type Form = { readonly kind: 'tag'; readonly tag: string; } | { readonly kind: 'plain'; readonly syntax: 'string' | 'boolean'; } | { readonly kind: 'plain'; readonly syntax: 'number' | 'bigint'; }",
        "./a: type Mixed = { readonly kind: 'plain'; readonly syntax: 'a' | 'b'; } | { readonly kind: 'plain'; readonly syntax: 'c' | (string & {}); }",
        "./a: type Split = { readonly kind: 'plain'; readonly syntax: 'string'; } | { readonly kind: 'plain'; readonly syntax: 'number'; }",
      ),
    );
    deepStrictEqual(
      sets.filter(({ name }) => name.includes('.')).map(({ name, open }) => [name, open]),
      [
        ['Form.plain.syntax', false],
        ['Mixed.plain.syntax', true],
        ['Split.plain.syntax', false],
      ],
    );
  });

  it('reads a second property that tells members of one kind apart as a set, open only with FutureCase', () => {
    const named = (line) => findValueSets(api(line)).map(({ name, open }) => [name, open]);
    deepStrictEqual(
      named(
        "./a: type S = { readonly kind: FutureCase; } | { readonly kind: 'rename' | 'convert'; readonly entity: FutureCase; } | { readonly kind: 'rename'; readonly entity: 'model'; } | { readonly kind: 'rename'; readonly entity: 'field'; } | { readonly kind: 'convert'; readonly entity: 'model'; }",
      ),
      [
        ['S', true],
        ['S.convert.entity', true],
        ['S.rename.entity', true],
      ],
    );
    deepStrictEqual(
      named(
        "./a: type S = { readonly kind: FutureCase; } | { readonly kind: 'rename'; readonly entity: 'model'; } | { readonly kind: 'rename'; readonly entity: 'field'; } | { readonly kind: 'convert'; readonly entity: 'model'; }",
      ),
      [
        ['S', true],
        ['S.rename.entity', false],
      ],
    );
  });

  it('drops null and undefined from a property union', () => {
    const [set] = findValueSets(
      api("./a: interface Row, readonly required property status: 'applied' | 'pending' | null"),
    );
    strictEqual(set.name, 'Row.status');
  });
});

describe('findValueSets on a union told apart by a property other than kind', () => {
  const named = (...lines) => findValueSets(api(...lines)).map(({ name, open }) => [name, open]);

  it('finds a union of inline objects by the property, named Type.property, and its open form', () => {
    deepStrictEqual(
      findValueSets(
        api(
          "./a: type Difference = { readonly setting: 'change'; readonly declared: string; } | { readonly setting: 'dataLoss'; readonly declared: number; }",
          "./a: type OpenDifference = { readonly setting: 'change'; readonly declared: string; } | { readonly setting: FutureCase; readonly declared: unknown; }",
        ),
      ),
      [
        {
          name: 'Difference.setting',
          shape: 'objects',
          property: 'setting',
          open: false,
          paths: ['./a'],
        },
        {
          name: 'OpenDifference.setting',
          shape: 'objects',
          property: 'setting',
          open: true,
          paths: ['./a'],
        },
      ],
    );
  });

  it('reads named members, their inherited properties, and members that name another union', () => {
    deepStrictEqual(
      named(
        './a: interface Base, readonly required property phase: "plan"',
        './a: interface Cast extends Base',
        "./a: interface Cast, readonly required property by: 'cast'",
        './a: class Conversion extends Base',
        "./a: class Conversion, readonly required property by: 'conversion'",
        "./a: type Third = { readonly by: 'third'; readonly phase: 'plan'; }",
        './a: type Failed = Cast | Conversion',
        './a: type AnyFailed = Failed | Third',
      ),
      [
        ['AnyFailed.by', false],
        ['Failed.by', false],
      ],
    );
  });

  it('takes a property whose values do not overlap, even when a member gives several', () => {
    deepStrictEqual(
      named(
        "./a: type Signed = { readonly status: 'created' | 'unchanged'; } | { readonly status: 'updated'; readonly previous: string; }",
        "./a: type Relation = { readonly cardinality: '1:1' | '1:N'; } | { readonly cardinality: '1:1' | 'N:1'; readonly on: string; }",
      ),
      [['Signed.status', false]],
    );
  });

  it('takes a property with repeated values when members that share one give it alone', () => {
    deepStrictEqual(
      named(
        "./a: type Signature = { readonly status: 'conflict'; readonly reason: 'hash'; } | { readonly status: 'conflict'; readonly reason: 'policies'; } | { readonly status: 'created' | 'unchanged'; } | { readonly status: 'updated'; }",
        "./a: type Shared = { readonly status: 'a' | 'b'; } | { readonly status: 'b'; } | { readonly status: 'c'; }",
      ),
      [
        ['Signature.conflict.reason', false],
        ['Signature.status', false],
      ],
    );
  });

  it('reads each of two properties that both tell the members apart as its own set', () => {
    deepStrictEqual(
      named(
        './a: class CreateIndex, readonly required property factoryName: "createIndex"',
        './a: class CreateIndex, readonly required property operationClass: "additive"',
        './a: class DropIndex, readonly required property factoryName: "dropIndex"',
        './a: class DropIndex, readonly required property operationClass: "widening"',
        './a: type Companion = CreateIndex | DropIndex',
      ),
      [
        ['Companion.factoryName', false],
        ['Companion.operationClass', false],
      ],
    );
  });

  it('skips a property whose values are true and false, but reads the sets on the members of each', () => {
    deepStrictEqual(
      named(
        "./a: type Canonical = { readonly ok: false; readonly reason: 'nul' | 'too-large'; readonly offset: number; } | { readonly ok: true; readonly text: string; }",
        "./a: type Written = { readonly ok: false; readonly reason: 'not-a-literal'; readonly found: 'a list' | 'an object' | (string & {}); } | { readonly ok: false; readonly reason: 'nul' | 'too-large'; } | { readonly ok: false; readonly reason: FutureCase; } | { readonly ok: true; }",
        './a: type Plain = { readonly ok: false; } | { readonly ok: true; }',
      ),
      [
        ['Canonical.false.reason', false],
        ['Written.false.found', true],
        ['Written.false.reason', true],
      ],
    );
  });

  it('reads a set on the members of one value, with numbers as values', () => {
    deepStrictEqual(
      named(
        "./a: type Update = { readonly op: '$set'; readonly path: string; } | { readonly op: '$pop'; readonly direction: -1 | 1; }",
        "./a: type Settlement = { readonly by: 'commit'; readonly outcome: 'failed' | 'succeeded'; } | { readonly by: 'rollback'; readonly outcome: 'failed' | 'succeeded'; readonly commitAttempted: boolean; }",
      ),
      [
        ['Settlement.by', false],
        ['Settlement.commit.outcome', false],
        ['Settlement.rollback.outcome', false],
        ['Update.$pop.direction', false],
        ['Update.op', false],
      ],
    );
  });

  it('reads a union by another property when its kind is not a literal in every member, abstract properties included', () => {
    deepStrictEqual(
      named(
        './a: class Base, abstract readonly optional property kind?: string',
        './a: class Index extends Base',
        './a: class Index, readonly required property nodeKind: "index"',
        './a: class Collection extends Base',
        './a: class Collection, readonly required property nodeKind: "collection"',
        './a: type AnyNode = Collection | Index',
        './a: abstract class Shape, abstract readonly required property form: "square"',
        './a: abstract class Round, abstract readonly required property form: "circle"',
        './a: type AnyShape = Round | Shape',
      ),
      [
        ['AnyNode.nodeKind', false],
        ['AnyShape.form', false],
      ],
    );
  });

  it('does not read a static property of the members as the property that tells them apart', () => {
    deepStrictEqual(
      named(
        "./a: class A, static readonly required property tag: 'a'",
        "./a: class B, static readonly required property tag: 'b'",
        './a: type U = A | B',
      ),
      [],
    );
  });

  it('reads a value that holds a quote, written in either quotes', () => {
    deepStrictEqual(
      named(
        "./a: type Said = { readonly word: \"can't\"; readonly note: 'x' | 'y'; } | { readonly word: 'won\\'t'; }",
        "./a: type Same = { readonly word: \"a\"; } | { readonly word: 'a'; } | { readonly word: 'b'; }",
      ),
      [
        ["Said.can't.note", false],
        ['Said.word', false],
        ['Same.word', false],
      ],
    );
  });

  it('reads only kind when every member has a literal kind', () => {
    deepStrictEqual(
      named(
        "./a: type Element = { readonly kind: 'a'; readonly type: 'node'; } | { readonly kind: 'b'; readonly type: 'token'; }",
      ),
      [['Element', false]],
    );
  });

  it('does not read a union with a member written as a type operator', () => {
    deepStrictEqual(
      named(
        "./a: type Report = { readonly verb: FutureCase; } | { readonly verb: 'allow'; } | { readonly verb: Exclude<Kinds, 'x'>; }",
        "./a: type Outcome = { readonly status: 'failed'; } | Exclude<Signature, Conflict>",
      ),
      [],
    );
  });
});

describe('checkValueSets', () => {
  const lists = [
    {
      package: PACKAGE,
      text: api(
        "./a: type Code = NonExhaustive<'A' | 'B'>",
        "./a: type Direction = 'asc' | 'desc'",
        "./a: type Unmarked = 'x' | 'y'",
      ),
    },
  ];
  const closedDirection = {
    package: PACKAGE,
    type: 'Direction',
    status: 'closed',
    reason: 'A sort runs one of two ways.',
  };

  it('fails on a set that neither carries the catch-all member nor is declared', () => {
    const problems = checkValueSets(lists, [closedDirection]);
    deepStrictEqual(problems.length, 1);
    match(problems[0], /@prisma\/orm-example: Unmarked \(\.\/a\) is neither open nor declared/);
  });

  it('fails on a declaration that names no exported set', () => {
    const stale = { package: PACKAGE, type: 'Gone', status: 'closed', reason: 'It was.' };
    const unmarked = { ...closedDirection, type: 'Unmarked' };
    const problems = checkValueSets(lists, [closedDirection, unmarked, stale]);
    deepStrictEqual(problems.length, 1);
    match(problems[0], /Gone is declared .* but @prisma\/orm-example has no such set/);
  });

  it('fails on a declaration of a set that is open', () => {
    const problems = checkValueSets(lists, [
      closedDirection,
      { ...closedDirection, type: 'Unmarked' },
      { ...closedDirection, type: 'Code' },
    ]);
    deepStrictEqual(problems.length, 1);
    match(problems[0], /Code carries the catch-all member, so it is open/);
  });

  it('fails on a declaration with no reason or an unknown status', () => {
    const problems = checkValueSets(lists, [
      { ...closedDirection, reason: '' },
      { ...closedDirection, type: 'Unmarked', status: 'pending' },
    ]);
    deepStrictEqual(problems.length, 2);
    match(problems[0], /Direction: the declaration needs a reason/);
    match(problems[1], /Unmarked: status "pending" is not one of closed, input, type-parameter/);
  });

  it('fails on a declaration with a key the format does not have', () => {
    const problems = checkValueSets(lists, [
      { ...closedDirection, recommended: 'open' },
      { ...closedDirection, type: 'Unmarked' },
    ]);
    deepStrictEqual(problems.length, 1);
    match(problems[0], /Direction: the declaration has the key "recommended"/);
  });

  it('fails on two entries for one set', () => {
    const problems = checkValueSets(lists, [
      closedDirection,
      { ...closedDirection, type: 'Unmarked' },
      { ...closedDirection, status: 'input' },
    ]);
    deepStrictEqual(problems.length, 1);
    match(problems[0], /Direction is declared twice/);
  });

  it('fails on a set whose owner has a numbered name, declared or not', () => {
    const numbered = [
      {
        package: PACKAGE,
        text: api(
          "(not exported) interface Options_2, readonly required property onDelete: 'a' | 'b'",
        ),
      },
    ];
    const declaration = {
      package: PACKAGE,
      type: 'Options_2.onDelete',
      status: 'input',
      reason: 'Users pass it in.',
    };
    for (const declarations of [[], [declaration]]) {
      const problems = checkValueSets(numbered, declarations);
      deepStrictEqual(problems.length, 1);
      match(
        problems[0],
        /Options_2\.onDelete \(\(not exported\)\) is on a type with a numbered name.*give it a stable name, or type it with a declared set/,
      );
    }
  });

  it('names the catch-all with the property that tells the members apart', () => {
    const problems = checkValueSets(
      [
        {
          package: PACKAGE,
          text: api(
            "./a: type Difference = { readonly setting: 'change'; } | { readonly setting: 'dataLoss'; }",
          ),
        },
      ],
      [],
    );
    deepStrictEqual(problems.length, 1);
    match(
      problems[0],
      /Difference\.setting \(\.\/a\) is neither open nor declared: write its type as `NonExhaustive<…, 'setting'>`/,
    );
  });

  it('fails on a catch-all member written by hand on a union of strings or of objects', () => {
    const problems = checkValueSets(
      [
        {
          package: PACKAGE,
          text: api(
            "./a: type Code = 'A' | 'B' | (string & {})",
            "./a: type Change = { readonly kind: 'a'; } | { readonly kind: FutureCase; }",
            "./a: type Rename = { readonly kind: 'rename'; readonly entity: 'field'; } | { readonly kind: 'rename'; readonly entity: FutureCase; }",
            "./a: type Shape = { readonly mode: 'x' | (string & {}); }",
            "./a: interface Options, readonly required property mode: 'x' | 'y' | (string & {})",
            "./a: type Wrapped = NonExhaustive<'A' | 'B'>",
            "./a: type Prefixed = 'MIGRATION.A' | (`MIGRATION.${string}` & {})",
            './a: type Width = 1 | 2 | (number & {})',
          ),
        },
      ],
      [],
    );
    deepStrictEqual(
      problems
        .filter((problem) => problem.includes('by hand'))
        .map((problem) => problem.split(' (')[0]),
      [
        '@prisma/orm-example: Code',
        '@prisma/orm-example: Change',
        '@prisma/orm-example: Rename',
        '@prisma/orm-example: Shape.mode',
        '@prisma/orm-example: Options.mode',
      ],
    );
    match(
      problems[0],
      /writes its catch-all member by hand: write its type with `NonExhaustive<…>`/,
    );
  });

  it('passes when every set is open or declared', () => {
    deepStrictEqual(
      checkValueSets(lists, [closedDirection, { ...closedDirection, type: 'Unmarked' }]),
      [],
    );
  });
});

describe('the committed lists', () => {
  it('declare every exported set', () => {
    const problems = checkValueSets(
      readPublishedLists(root),
      readDeclarations(join(root, DECLARATIONS_FILE)),
    );
    deepStrictEqual(problems, []);
  });
});

describe('what each catch-all member allows', () => {
  const helper = readFileSync(
    join(root, 'packages/1-framework/0-foundation/utils/src/types.ts'),
    'utf8',
  );
  const source = [
    ...helper.split('\n'),
    "interface Sel { readonly kind: 'select'; readonly table: string }",
    "interface Ins { readonly kind: 'insert'; readonly rows: number }",
    "type Strings = NonExhaustive<'a' | 'b'>;",
    "type Codes = 'M.A' | 'M.B' | (`M.${string}` & {});",
    'type Versions = 15 | 16 | (number & {});',
    "type Sentinel = NonExhaustive<Sel | Ins, 'kind'>;",
    'type WideKind = Sel | Ins | { readonly kind: string & {} };',
    'declare const sentinel: Sentinel;',
    'declare const wide: WideKind;',
    "export const narrowsSentinel = sentinel.kind === 'select' ? sentinel.table : '';",
    "export const narrowsWide = wide.kind === 'select' ? wide.table : '';",
    "export const namedString: Strings = 'a';",
    "export const namedCode: Codes = 'M.A';",
    'export const namedVersion: Versions = 15;',
    "export const keepsPrefix: Codes = 'X.A';",
    'export function strings(x: Strings) {',
    "  if (x === 'a' || x === 'b') return x;",
    '  const neverString: never = x;',
    '  return neverString;',
    '}',
    'export function codes(x: Codes) {',
    "  if (x === 'M.A' || x === 'M.B') return x;",
    '  const neverCode: never = x;',
    '  return neverCode;',
    '}',
    'export function versions(x: Versions) {',
    '  if (x === 15 || x === 16) return x;',
    '  const neverVersion: never = x;',
    '  return neverVersion;',
    '}',
    'export function objects(x: Sentinel) {',
    "  if (x.kind === 'select') return x.table;",
    "  if (x.kind === 'insert') return x.rows;",
    '  const neverObject: never = x;',
    '  return neverObject;',
    '}',
    "export const forged: Sentinel = { kind: 'update' };",
    "export const forgedLater: Sentinel = { kind: 'a case a later 8.x release adds' };",
    'export function laterKind(x: Sentinel): string {',
    "  if (x.kind === 'select' || x.kind === 'insert') return x.kind;",
    '  const later: FutureCase = x.kind;',
    '  return `a later kind ${later}`;',
    '}',
    "export const completeKind = sentinel.kind === '';",
    "export const complete: Strings = '';",
  ].join('\n');
  const options = { strict: true, noEmit: true, types: [], target: ts.ScriptTarget.ES2022 };
  const host = {
    getScriptFileNames: () => ['sets.ts'],
    getScriptVersion: () => '1',
    getScriptSnapshot: (name) => {
      if (name === 'sets.ts') return ts.ScriptSnapshot.fromString(source);
      const text = ts.sys.readFile(name);
      return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text);
    },
    getCurrentDirectory: () => root,
    getCompilationSettings: () => options,
    getDefaultLibFileName: (settings) => ts.getDefaultLibFilePath(settings),
    fileExists: (name) => name === 'sets.ts' || ts.sys.fileExists(name),
    readFile: (name) => (name === 'sets.ts' ? source : ts.sys.readFile(name)),
  };
  const service = ts.createLanguageService(host);
  const lines = source.split('\n');
  const errorLines = ts
    .getPreEmitDiagnostics(service.getProgram())
    .map((d) => lines[d.file.getLineAndCharacterOfPosition(d.start).line].trim())
    .sort();

  it('stops a never check over every open form, keeps narrowing with the sentinel, and keeps a prefix', () => {
    deepStrictEqual(errorLines, [
      'const neverCode: never = x;',
      'const neverObject: never = x;',
      'const neverString: never = x;',
      'const neverVersion: never = x;',
      "export const completeKind = sentinel.kind === '';",
      "export const forged: Sentinel = { kind: 'update' };",
      "export const forgedLater: Sentinel = { kind: 'a case a later 8.x release adds' };",
      "export const keepsPrefix: Codes = 'X.A';",
      "export const narrowsWide = wide.kind === 'select' ? wide.table : '';",
    ]);
  });

  it('offers the named kinds in completion, and not the value for a later kind', () => {
    const position = source.lastIndexOf("=== ''") + 5;
    const names = service
      .getCompletionsAtPosition('sets.ts', position, {})
      ?.entries.map(({ name }) => name);
    deepStrictEqual(names?.sort(), ['insert', 'select']);
  });

  it('still offers the named values in completion', () => {
    const position = source.lastIndexOf("''") + 1;
    const names = service
      .getCompletionsAtPosition('sets.ts', position, {})
      ?.entries.map(({ name }) => name);
    deepStrictEqual(
      ['a', 'b'].filter((name) => names?.includes(name)),
      ['a', 'b'],
    );
  });
});
