import type { FutureCase } from '@internal/utils/types';
import { describe, expect, it } from 'vitest';
import { printedPlanCommand, printedWayToTarget } from '../../src/utils/printed-command';

const LATER = 'later' as unknown as FutureCase;

const LATER_ONE = { kind: LATER } as const;

describe('printed commands for a plan argument a later release adds', () => {
  it('treats a start its own release cannot produce as a bug', () => {
    expect(() => printedPlanCommand(undefined, LATER_ONE, [])).toThrow(
      'A plan argument of kind "later" has no flags.',
    );
  });

  it('treats a target its own release cannot produce as a bug', () => {
    expect(() =>
      printedWayToTarget(undefined, { from: { kind: 'default' }, to: LATER_ONE }, [], 'db migrate'),
    ).toThrow('A plan target of kind "later" has no wording.');
  });
});
