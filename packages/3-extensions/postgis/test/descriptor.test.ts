import { describe, expect, it } from 'vitest';
import { postgisExtensionDescriptor } from '../src/exports/control';

describe('postgis control descriptor', () => {
  it('carries no contract space, so the application declares the database extension', () => {
    expect({
      id: postgisExtensionDescriptor.id,
      contractSpace: postgisExtensionDescriptor.contractSpace,
    }).toEqual({
      id: 'postgis',
      contractSpace: undefined,
    });
  });
});
