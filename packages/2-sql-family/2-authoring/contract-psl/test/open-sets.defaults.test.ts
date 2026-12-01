import type { FieldSymbol } from '@internal/psl-parser';
import type { PslSources } from '@internal/psl-parser/syntax';
import type { FutureCase } from '@internal/utils/types';
import { describe, expect, it } from 'vitest';
import { resolveFieldTypeDescriptor } from '../src/psl-column-resolution';

const LATER = 'later' as unknown as FutureCase;

describe('defaults over sets a later release may add to', () => {
  it('treats a type resolution its own release cannot produce as a bug', () => {
    expect(() =>
      resolveFieldTypeDescriptor({
        field: { malformedType: false, node: { syntax: {} } } as unknown as FieldSymbol,
        resolution: { kind: LATER },
        sources: {} as PslSources,
        entityLabel: 'Field "User.id"',
        diagnostics: [],
      } as unknown as Parameters<typeof resolveFieldTypeDescriptor>[0]),
    ).toThrow('The type of Field "User.id" resolved to a later.');
  });
});
