import { UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { createContract } from '@repo/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sqlContractFormatVersion } from '../src/format-version';
import type { FormatVersionContent } from '../src/format-version-content';
import type { SqlStorage } from '../src/types';
import { validateSqlContractFully } from '../src/validators';

const content = vi.hoisted((): FormatVersionContent[] => []);
vi.mock('../src/format-version-content', () => ({ formatVersionContent: content }));

function contractNamed(name: string) {
  return createContract<SqlStorage>({
    storage: {
      namespaces: {
        [UNBOUND_NAMESPACE_ID]: {
          id: UNBOUND_NAMESPACE_ID,
          kind: 'test-sql-namespace',
          entries: { table: {} },
        },
      },
    },
    meta: { name },
  });
}

const plain = contractNamed('plain');
const withNewContent = contractNamed('new');

beforeEach(() => {
  content.splice(0, content.length, {
    version: 2,
    nameIn: ({ meta }) => (meta['name'] === 'new' ? 'the new thing "a"' : undefined),
  });
});

describe('sqlContractFormatVersion', () => {
  it('is 1 for a contract with no content that version 2 added', () => {
    expect(sqlContractFormatVersion(plain)).toBe(1);
  });

  it('is 2 for a contract with such content', () => {
    expect(sqlContractFormatVersion(withNewContent)).toBe(2);
  });
});

describe('validateSqlContractFully and content that version 2 added', () => {
  it('refuses it in a version 1 file, naming every such content', () => {
    content.push({ version: 2, nameIn: () => 'the other thing "b"' });
    expect(() => validateSqlContractFully({ formatVersion: 1, ...withNewContent })).toThrowError(
      expect.objectContaining({
        code: 'CONTRACT.VALIDATION_FAILED',
        phase: 'structural',
        message: expect.stringContaining(
          'is in format version 1 but has content that needs format version 2: the new thing "a", the other thing "b".',
        ),
      }) as unknown as Error,
    );
  });

  it.each([
    ['a version 2 file', { formatVersion: 2, ...withNewContent }],
    ['a contract in memory, which has no format version', withNewContent],
  ])('accepts it in %s', (_, value) => {
    expect(() => validateSqlContractFully(value)).not.toThrow();
  });

  it('accepts a version 1 file without it', () => {
    expect(() => validateSqlContractFully({ formatVersion: 1, ...plain })).not.toThrow();
  });
});
