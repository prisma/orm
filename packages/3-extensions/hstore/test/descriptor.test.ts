import { describe, expect, it } from 'vitest';
import hstoreExtensionDescriptor from '../src/exports/control';

describe('hstore control descriptor', () => {
  it('carries no contract space, so the application declares the database extension', () => {
    expect({
      id: hstoreExtensionDescriptor.id,
      contractSpace: hstoreExtensionDescriptor.contractSpace,
    }).toEqual({
      id: 'hstore',
      contractSpace: undefined,
    });
  });
});
