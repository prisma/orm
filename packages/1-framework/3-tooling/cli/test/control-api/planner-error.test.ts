import { describe, expect, it } from 'vitest';
import { mapPlannerError } from '../../src/control-api/operations/planner-error';

describe('mapPlannerError for a planner error a later release adds', () => {
  it('treats an error its own release cannot produce as a bug', () => {
    expect(() =>
      mapPlannerError(
        { kind: '%future added value', spaceId: 'cipherstash' },
        {} as Parameters<typeof mapPlannerError>[1],
      ),
    ).toThrow('The planner failed with an error of kind "%future added value".');
  });
});
