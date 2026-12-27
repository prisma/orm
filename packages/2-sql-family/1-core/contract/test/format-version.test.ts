import { convertContractDocument } from '@internal/contract/format-version';
import { UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { createContract } from '@repo/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sqlContractFormatVersion } from '../src/format-version';
import {
  type FormatVersionContent,
  SQL_CONTRACT_FORMAT_VERSIONS,
  type SqlContractJson,
} from '../src/format-version-content';
import { type SqlStorage, StorageTable } from '../src/types';
import { validateSqlContractFully } from '../src/validators';

const content = vi.hoisted((): FormatVersionContent[] => []);
vi.mock('../src/format-version-content', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/format-version-content')>()),
  formatVersionContent: content,
}));

const column = { codecId: 'pg/text@1', dataType: 'pg/text', nullable: false, many: false } as const;

function contractWithTable(name: string) {
  return createContract<SqlStorage>({
    storage: {
      namespaces: {
        [UNBOUND_NAMESPACE_ID]: {
          id: UNBOUND_NAMESPACE_ID,
          kind: 'test-sql-namespace',
          entries: {
            table: {
              [name]: new StorageTable({
                columns: { id: column },
                uniques: [],
                indexes: [],
                foreignKeys: [],
              }),
            },
          },
        },
      },
    },
  });
}

function asJson(contract: unknown): SqlContractJson {
  return JSON.parse(JSON.stringify(contract));
}

const plain = contractWithTable('plain');
const withNewContent = contractWithTable('new');

beforeEach(() => {
  content.splice(0, content.length, {
    version: 2,
    nameIn: ({ storage }) =>
      storage.namespaces[UNBOUND_NAMESPACE_ID]?.entries['table']?.['new'] === undefined
        ? undefined
        : 'the new thing "a"',
  });
});

describe('SQL_CONTRACT_FORMAT_VERSIONS', () => {
  it('ends with the newest version the framework reads', () => {
    const newest = Math.max(...SQL_CONTRACT_FORMAT_VERSIONS);
    expect(() => convertContractDocument({ formatVersion: newest })).not.toThrow();
    expect(() => convertContractDocument({ formatVersion: newest + 1 })).toThrowError(
      expect.objectContaining({ code: 'CONTRACT.FORMAT_VERSION_NEWER' }) as unknown as Error,
    );
  });
});

describe('sqlContractFormatVersion', () => {
  it('is 1 for a contract with no content that version 2 added', () => {
    expect(sqlContractFormatVersion(asJson(plain))).toBe(1);
  });

  it('is 2 for a contract with such content', () => {
    expect(sqlContractFormatVersion(asJson(withNewContent))).toBe(2);
  });
});

describe('validateSqlContractFully and content that version 2 added', () => {
  it('refuses it in a version 1 file, naming every such content', () => {
    content.push({ version: 2, nameIn: () => 'the other thing "b"' });
    expect(() =>
      validateSqlContractFully({ formatVersion: 1, ...asJson(withNewContent) }),
    ).toThrowError(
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
    ['a version 2 file', { formatVersion: 2, ...asJson(withNewContent) }],
    ['a contract in memory, which has no format version', withNewContent],
  ])('accepts it in %s', (_, value) => {
    expect(() => validateSqlContractFully(value)).not.toThrow();
  });

  it('accepts a version 1 file without it', () => {
    expect(() => validateSqlContractFully({ formatVersion: 1, ...asJson(plain) })).not.toThrow();
  });
});
