import type { ControlFamilyInstance } from '@internal/framework-components/control';
import { structuredError } from '@internal/utils/structured-error';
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

  it('is false when the inference refuses with a structured error', async () => {
    const inferPslContract = vi
      .fn()
      .mockRejectedValue(structuredError('CONTRACT.INFER_UNSUPPORTED', 'not supported'));

    expect(await contractInferSucceeds(family({ inferPslContract }), schema)).toBe(false);
  });

  it('passes on an error that is not structured, since it is a bug', async () => {
    const bug = new TypeError('boom');
    const inferPslContract = vi.fn().mockRejectedValue(bug);

    await expect(contractInferSucceeds(family({ inferPslContract }), schema)).rejects.toBe(bug);
  });
});
