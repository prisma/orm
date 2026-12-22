import { describe, expect, it } from 'vitest';
import { ltreeExtensionDescriptor } from '../src/exports/control';

describe('ltree control descriptor', () => {
  it('carries no contract space, so the application declares the database extension', () => {
    expect({
      id: ltreeExtensionDescriptor.id,
      contractSpace: ltreeExtensionDescriptor.contractSpace,
    }).toEqual({
      id: 'ltree',
      contractSpace: undefined,
    });
  });
});
