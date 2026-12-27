import { deepStrictEqual } from 'node:assert/strict';
import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { printableNextActions } from '../src/printable-next-actions';
import {
  type NextAction,
  type StructuredErrorOptions,
  structuredError,
} from '../src/structured-error';

const actions: readonly NextAction[] = Object.freeze([
  { kind: 'run-command', label: 'Sign the database', command: '{bin} db sign' },
  { kind: 'open-url', label: 'Read the guide', url: 'https://example.com/guide' },
  { kind: 'user-choice', label: 'Or restore the file, then run `{bin} db verify`' },
  { kind: 'run-command', label: 'Run in order', commands: ['{bin} db init', '{bin} db verify'] },
]);

const PRINTED = [
  "label: 'Sign the database'",
  "command: 'prisma db sign'",
  "url: 'https://example.com/guide'",
  "label: 'Or restore the file, then run `prisma db verify`'",
  "commands: [ 'prisma db init', 'prisma db verify' ]",
];

function expectAdviceInFull(printed: string): void {
  for (const text of PRINTED) expect(printed).toContain(text);
  expect(printed).not.toContain('{bin}');
  expect(printed).not.toContain('[Object]');
  expect(printed).not.toContain('[Array]');
}

describe('printableNextActions', () => {
  const list = printableNextActions(actions);

  it('compares, serializes and clones as the plain list', () => {
    const plain = [...actions];

    expect(list).toEqual(plain);
    expect(plain).toEqual(list);
    expect(list).toStrictEqual(plain);
    expect(plain).toStrictEqual(list);
    deepStrictEqual(list, plain);
    expect(JSON.stringify(list)).toBe(JSON.stringify(plain));
    expect(structuredClone(list)).toStrictEqual(plain);
    expect(Array.isArray(list)).toBe(true);
    expect(Object.keys(list)).toEqual(Object.keys(plain));
    expect([...list, ...list]).toStrictEqual([...plain, ...plain]);
  });

  it('leaves the list it was given as it is', () => {
    expect(Object.getOwnPropertySymbols(actions)).toEqual([]);
  });

  it('gives the actions themselves to a runtime that passes no inspect function', () => {
    const print: unknown = Reflect.get(list, Symbol.for('nodejs.util.inspect.custom'));

    expect(print).toBeTypeOf('function');
    expect(Reflect.apply(Object(print), list, [2, {}])).toEqual([
      { kind: 'run-command', label: 'Sign the database', command: 'prisma db sign' },
      { kind: 'open-url', label: 'Read the guide', url: 'https://example.com/guide' },
      { kind: 'user-choice', label: 'Or restore the file, then run `prisma db verify`' },
      {
        kind: 'run-command',
        label: 'Run in order',
        commands: ['prisma db init', 'prisma db verify'],
      },
    ]);
  });
});

describe('next actions of another type, as an extension in JavaScript can pass them', () => {
  const raise = (nextActions: unknown) =>
    structuredError('A.B', 'Real failure', { nextActions } as StructuredErrorOptions);

  const throwing = Object.defineProperty({}, 'label', {
    enumerable: true,
    get: () => {
      throw new Error('no label');
    },
  });

  it.each([
    [
      'an action without a label',
      [{ kind: 'run-command', command: '{bin} db sign' }],
      "command: 'prisma db sign'",
    ],
    ['a label that is no text', [{ kind: 'user-choice', label: 7 }], 'label: 7'],
    [
      'commands that are one text',
      [{ label: 'Do it', commands: '{bin} db sign' }],
      "commands: 'prisma db sign'",
    ],
    ['a text in place of an action', ['Run `{bin} db sign`'], "'Run `prisma db sign`'"],
    ['null in the list', [null], 'nextActions: [ null ]'],
    ['an action that throws when it is read', [throwing], 'label: [Getter]'],
    ['null in place of the list', null, 'nextActions: null'],
    ['a text in place of the list', 'Do this', "nextActions: 'Do this'"],
  ])('does not hide the error: %s', (_what, nextActions, printed) => {
    const error = raise(nextActions);

    expect(error.nextActions).toEqual(nextActions);
    for (const logged of [error, new Error('outer', { cause: error })]) {
      expect(inspect(logged)).toContain('Real failure');
    }
    expect(inspect(error)).toContain(printed);
  });
});

describe('a log of an error structuredError() built', () => {
  const error = structuredError('CONTRACT.SIGNATURE_MISSING', 'Not signed', {
    nextActions: actions,
  });

  it('prints the advice in full, with the name of the binary', () => {
    expectAdviceInFull(inspect(error));
  });

  it('prints it in full when another error wraps ours, once and twice', () => {
    const once = new Error('outer', { cause: error });

    expectAdviceInFull(inspect(once));
    expectAdviceInFull(inspect(new Error('outermost', { cause: once })));
  });

  it('keeps {bin} in the data', () => {
    expect(error.nextActions).toStrictEqual([...actions]);
  });
});
