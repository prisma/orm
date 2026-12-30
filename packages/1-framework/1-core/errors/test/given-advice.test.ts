import { inspect } from 'node:util';
import type { NextAction } from '@internal/utils/structured-error';
import { describe, expect, it } from 'vitest';
import {
  CliStructuredError,
  errorContractValidationFailed,
  errorFileNotFound,
  errorUnexpected,
} from '../src/control';
import {
  errorDatabasePoliciesReadFailed,
  errorLedgerReadFailed,
  errorRuntime,
  errorSignatureReadFailed,
} from '../src/execution';

const nextActions: readonly NextAction[] = [
  { kind: 'run-command', label: 'Sign the database', command: '{bin} db sign' },
  { kind: 'open-url', label: 'Read the guide', url: 'https://example.com/guide' },
  { kind: 'user-choice', label: 'Or restore the file, then run `{bin} db verify`' },
];

const READ_AGAIN: NextAction = {
  kind: 'user-choice',
  label: 'Verify read permissions, connectivity, and locks, then retry.',
};

interface Advice {
  readonly fix?: string;
  readonly nextActions?: readonly NextAction[];
}

const factories: Readonly<
  Record<
    string,
    {
      readonly own: readonly NextAction[] | undefined;
      readonly raise: (advice: Advice) => CliStructuredError;
    }
  >
> = {
  errorRuntime: {
    own: undefined,
    raise: (advice) => errorRuntime('RUNTIME.EXAMPLE', 'Failed', advice),
  },
  errorUnexpected: {
    own: [{ kind: 'user-choice', label: 'Check the error message and try again' }],
    raise: (advice) => errorUnexpected('boom', advice),
  },
  errorFileNotFound: {
    own: [{ kind: 'user-choice', label: 'Check that the file path is correct' }],
    raise: (advice) => errorFileNotFound('contract.json', advice),
  },
  errorSignatureReadFailed: {
    own: [READ_AGAIN],
    raise: (advice) =>
      errorSignatureReadFailed({
        why: 'denied',
        space: 'app',
        signatureLocation: 'prisma.signatures',
        ...advice,
      }),
  },
  errorLedgerReadFailed: {
    own: [READ_AGAIN],
    raise: (advice) =>
      errorLedgerReadFailed({
        why: 'denied',
        space: 'app',
        ledgerLocation: 'prisma.ledger',
        ...advice,
      }),
  },
  errorDatabasePoliciesReadFailed: {
    own: [READ_AGAIN],
    raise: (advice) =>
      errorDatabasePoliciesReadFailed({
        why: 'denied',
        databaseConfigLocation: 'prisma.config',
        ...advice,
      }),
  },
};

describe.each(Object.entries(factories))('%s', (_name, { own, raise }) => {
  const adviceOf = (given: Advice) => {
    const { fix, nextActions } = raise(given);
    return { fix, nextActions };
  };

  it('gives its own advice when the caller gives none', () => {
    expect(adviceOf({})).toEqual({ fix: undefined, nextActions: own });
  });

  it("gives the caller's next actions in place of its own advice", () => {
    expect(adviceOf({ nextActions })).toEqual({ fix: undefined, nextActions });
    expect('fix' in raise({ nextActions })).toBe(false);
  });

  it('gives both when the caller gives both', () => {
    expect(adviceOf({ fix: 'Do this.', nextActions })).toEqual({ fix: 'Do this.', nextActions });
  });
});

it.each([
  [
    'errorSignatureReadFailed',
    'denied. Could not read the contract signature at prisma.signatures for space "app".',
  ],
  ['errorLedgerReadFailed', 'denied. Could not read the ledger at prisma.ledger for space "app".'],
  [
    'errorDatabasePoliciesReadFailed',
    "denied. Could not read the database's policies from prisma.config.",
  ],
] as const)(
  '%s says in its why what could not be read, only beside its own advice',
  (name, ownWhy) => {
    const whyGiven = (advice: Advice) => factories[name]?.raise(advice).why;
    expect([whyGiven({}), whyGiven({ fix: 'Do this.' }), whyGiven({ nextActions })]).toEqual([
      ownWhy,
      'denied',
      'denied',
    ]);
  },
);

describe.each(
  Object.entries({
    ...Object.fromEntries(
      Object.entries(factories).map(([name, { raise }]) => [name, () => raise({ nextActions })]),
    ),
    CliStructuredError: () => new CliStructuredError('CLI.EXAMPLE', 'Failed', { nextActions }),
  }),
)('a log of an error %s built', (_name, raise) => {
  it.each([
    ['by itself', (error: Error) => error],
    ['wrapped once', (error: Error) => new Error('outer', { cause: error })],
    [
      'wrapped twice',
      (error: Error) => new Error('outermost', { cause: new Error('outer', { cause: error }) }),
    ],
  ])('prints the advice in full, %s', (_wrapping, wrap) => {
    const printed = inspect(wrap(raise()));

    expect(printed).toContain("command: 'prisma db sign'");
    expect(printed).toContain("url: 'https://example.com/guide'");
    expect(printed).toContain("label: 'Or restore the file, then run `prisma db verify`'");
    expect(printed).toContain("kind: 'run-command'");
    expect(printed).not.toContain('{bin}');
  });
});

it('a log prints the advice of an error with advice of its own', () => {
  const wrapped = new Error('outer', { cause: errorContractValidationFailed('refused') });

  expect(inspect(wrapped)).toContain("command: 'prisma contract emit'");
});
