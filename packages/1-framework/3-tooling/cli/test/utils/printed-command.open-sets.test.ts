import { describe, expect, it } from 'vitest';
import { printedPlanCommand, printedWayToTarget } from '../../src/utils/printed-command';

const LATER = { kind: '%future added value' } as const;

describe('printed commands for a plan argument a later release adds', () => {
  it('treats a start its own release cannot produce as a bug', () => {
    expect(() => printedPlanCommand(undefined, LATER, [])).toThrow(
      'A plan argument of kind "%future added value" has no flags.',
    );
  });

  it('treats a target its own release cannot produce as a bug', () => {
    expect(() =>
      printedWayToTarget(undefined, { from: { kind: 'default' }, to: LATER }, [], 'db migrate'),
    ).toThrow('A plan target of kind "%future added value" has no wording.');
  });
});
