import type { ControlFamilyInstance } from '@internal/framework-components/control';
import { describe, expect, it, vi } from 'vitest';
import { contractInferSucceeds } from '../../src/control-api/operations/contract-infer-succeeds';

const schema = { tables: {} };
const family = (members: object) =>
  ({ familyId: 'sql', ...members }) as unknown as ControlFamilyInstance<'sql', unknown>;

describe('contractInferSucceeds', () => {
  it('tries the inference on the schema it is given', async () => {
    const inferPslContract = vi.fn().mockResolvedValue({});

    expect(await contractInferSucceeds(family({ inferPslContract }), schema)).toBe(true);
    expect(inferPslContract).toHaveBeenCalledWith(schema);
  });

  it('is false for a family that cannot infer a contract', async () => {
    expect(await contractInferSucceeds(family({}), schema)).toBe(false);
  });

  it('is false, and does not throw, when the inference fails for any reason', async () => {
    const inferPslContract = vi.fn().mockRejectedValue(new TypeError('boom'));

    expect(await contractInferSucceeds(family({ inferPslContract }), schema)).toBe(false);
  });
});
