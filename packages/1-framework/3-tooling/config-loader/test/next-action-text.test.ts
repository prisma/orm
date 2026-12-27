import type { NextAction } from '@internal/utils/structured-error';
import { describe, expect, it } from 'vitest';
import { nextActionText } from '../src/next-action-text';

const nextActions: readonly NextAction[] = [
  { kind: 'run-command', label: 'Sign the database', command: '{bin} db sign' },
  { kind: 'open-url', label: 'Read the guide', url: 'https://example.com/guide' },
  { kind: 'user-choice', label: 'Or restore the file, then run `{bin} db verify`' },
];

describe('nextActionText', () => {
  it('gives the label with the command or URL, and prisma for {bin}', () => {
    expect(nextActions.map(nextActionText)).toEqual([
      'Sign the database: prisma db sign',
      'Read the guide: https://example.com/guide',
      'Or restore the file, then run `prisma db verify`',
    ]);
  });

  it('gives a command that is its own label once', () => {
    expect(
      nextActionText({ kind: 'run-command', label: '{bin} db sign', command: '{bin} db sign' }),
    ).toBe('prisma db sign');
  });
});
