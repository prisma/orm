import type { NextAction } from '@internal/utils/structured-error';
import { structuredError } from '@internal/utils/structured-error';
import { describe, expect, it, vi } from 'vitest';
import { errorAdvice } from '../src/error-advice';
import { interpretPost } from './foreign-key-backing-index.support';

const buildFailure = vi.hoisted((): { current: Error | undefined } => ({ current: undefined }));

vi.mock('@internal/sql-contract-ts/contract-builder', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@internal/sql-contract-ts/contract-builder')>();
  return {
    ...actual,
    buildSqlContractFromDefinition: () => {
      throw buildFailure.current;
    },
  };
});

const nextActions: readonly NextAction[] = [
  { kind: 'run-command', label: 'Sign the database', command: '{bin} db sign' },
  { kind: 'open-url', label: 'Read the guide', url: 'https://example.com/guide' },
  { kind: 'user-choice', label: 'Or restore the file, then run `{bin} db verify`' },
  { kind: 'run-command', label: 'Run in order', commands: ['{bin} db init', '{bin} db verify'] },
];

describe('errorAdvice', () => {
  it('gives each next action with its command or URL, and prisma for {bin}', () => {
    expect(nextActions.map((action) => errorAdvice({ nextActions: [action] }))).toEqual([
      'Sign the database: prisma db sign',
      'Read the guide: https://example.com/guide',
      'Or restore the file, then run `prisma db verify`',
      'Run in order: prisma db init && prisma db verify',
    ]);
  });

  it('gives a command that is its own label once', () => {
    expect(
      errorAdvice({
        nextActions: [{ kind: 'run-command', label: '{bin} db sign', command: '{bin} db sign' }],
      }),
    ).toBe('prisma db sign');
  });

  it('gives what it can read of values of another type', () => {
    const advised = (nextActions: unknown) =>
      errorAdvice({ nextActions } as Parameters<typeof errorAdvice>[0]);

    expect(
      advised([
        { kind: 'run-command', command: '{bin} db sign' },
        { kind: 'user-choice' },
        { kind: 'user-choice', label: 7 },
        { kind: 'run-command', label: 'Run', commands: [null] },
        'Run `{bin} db verify`',
        null,
      ]),
    ).toBe('prisma db sign; Run; Run `prisma db verify`');
    expect([null, 'Do this'].map(advised)).toEqual([undefined, undefined]);
  });

  it('gives nothing for an error that advises nothing', () => {
    expect([errorAdvice({}), errorAdvice({ nextActions: [] })]).toEqual([undefined, undefined]);
  });
});

describe('the diagnostic of a refused relation index', () => {
  const messages = (advice: {
    readonly fix?: string;
    readonly nextActions?: readonly NextAction[];
  }) => {
    buildFailure.current = structuredError('CONTRACT.ARGUMENT_INVALID', 'It names no index.', {
      ...advice,
      meta: {
        reason: 'foreign-key-index-unresolved',
        namespaceId: 'public',
        tableName: 'post',
        columns: ['authorId'],
        index: 'gone',
      },
    });
    const result = interpretPost({ psl: { relation: ', index: "gone"' }, ts: {} });
    return result.ok ? [] : result.failure.diagnostics.map(({ message }) => message);
  };

  it('shows every next action', () => {
    expect(messages({ nextActions })).toEqual([
      'It names no index. Sign the database: prisma db sign; Read the guide: https://example.com/guide; Or restore the file, then run `prisma db verify`; Run in order: prisma db init && prisma db verify',
    ]);
  });

  it('shows the fix as it is written', () => {
    expect(messages({ fix: 'Run `{bin} db sign`.' })).toEqual([
      'It names no index. Run `{bin} db sign`.',
    ]);
  });
});
