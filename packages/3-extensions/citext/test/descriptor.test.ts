import { describe, expect, it } from 'vitest';
import { citextExtensionDescriptor } from '../src/exports/control';

describe('citext control descriptor', () => {
  it('carries no contract space, so the application declares the database extension', () => {
    expect({
      id: citextExtensionDescriptor.id,
      contractSpace: citextExtensionDescriptor.contractSpace,
    }).toEqual({
      id: 'citext',
      contractSpace: undefined,
    });
  });
});
