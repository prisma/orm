import { describe, expect, it } from 'vitest';
import { pgvectorExtensionDescriptor } from '../src/exports/control';

describe('pgvector control descriptor', () => {
  it('carries no contract space, so the application declares the database extension', () => {
    expect({
      id: pgvectorExtensionDescriptor.id,
      contractSpace: pgvectorExtensionDescriptor.contractSpace,
    }).toEqual({
      id: 'pgvector',
      contractSpace: undefined,
    });
  });
});
