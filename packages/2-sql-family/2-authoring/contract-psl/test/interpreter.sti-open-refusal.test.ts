import type * as ContractBuilder from '@internal/sql-contract-ts/contract-builder';
import type { FutureCase } from '@internal/utils/types';
import { describe, expect, it, vi } from 'vitest';
import { actor, contact, diagnosticsOf, humanWithContact } from './sti-variant-support';

const LATER = 'later' as unknown as FutureCase;

vi.mock('@internal/sql-contract-ts/contract-builder', async (importOriginal) => {
  const original = await importOriginal<typeof ContractBuilder>();
  return {
    ...original,
    mergeSharedTable: (input: Parameters<typeof original.mergeSharedTable>[0]) => ({
      ...original.mergeSharedTable(input),
      refusals: [{ kind: LATER, variant: 'HumanActor' }],
    }),
  };
});

describe('a shared-table refusal of a kind a later release adds', () => {
  it('is treated as a bug of the release', () => {
    expect(() => diagnosticsOf([contact, actor, humanWithContact('')].join('\n\n'))).toThrow(
      /words every shared-table refusal of its own release/,
    );
  });
});
