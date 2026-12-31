import type { NextAction } from '@internal/utils/structured-error';
import { describe, expect, it } from 'vitest';
import { nextActionTexts } from '../src/next-action-text';

const nextActions: readonly NextAction[] = [
  { kind: 'run-command', label: 'Sign the database', command: '{bin} db sign' },
  { kind: 'open-url', label: 'Read the guide', url: 'https://example.com/guide' },
  { kind: 'user-choice', label: 'Or restore the file, then run `{bin} db verify`' },
  { kind: 'run-command', label: 'Run in order', commands: ['{bin} db init', '{bin} db verify'] },
];

describe('nextActionTexts', () => {
  it('gives the label with the command or URL, and prisma for {bin}', () => {
    expect(nextActionTexts(nextActions)).toEqual([
      'Sign the database: prisma db sign',
      'Read the guide: https://example.com/guide',
      'Or restore the file, then run `prisma db verify`',
      'Run in order: prisma db init && prisma db verify',
    ]);
  });

  it('gives a command that is its own label once', () => {
    expect(
      nextActionTexts([{ kind: 'run-command', label: '{bin} db sign', command: '{bin} db sign' }]),
    ).toEqual(['prisma db sign']);
  });

  it('gives what it can read of values of another type', () => {
    expect(
      nextActionTexts([
        { kind: 'run-command', command: '{bin} db sign' },
        { kind: 'user-choice' },
        { kind: 'user-choice', label: 7 },
        { kind: 'run-command', label: 'Run', commands: [null] },
        'Run `{bin} db verify`',
        null,
      ]),
    ).toEqual(['prisma db sign', 'Run', 'Run `prisma db verify`']);
    expect([null, undefined, 'Do this'].map(nextActionTexts)).toEqual([[], [], []]);
  });
});
