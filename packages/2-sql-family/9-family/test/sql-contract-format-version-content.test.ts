import { isPlainRecord } from '@internal/contract/is-plain-record';
import { UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { createSqlContract } from '@repo/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FormatVersionContent } from '../../1-core/contract/src/format-version-content';
import { TestSqlNamespace } from '../../1-core/contract/test/test-support';
import { TestSqlContractSerializer } from './test-sql-contract-serializer';

const content = vi.hoisted((): FormatVersionContent[] => []);
vi.mock('../../1-core/contract/src/format-version-content', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../1-core/contract/src/format-version-content')>()),
  formatVersionContent: content,
}));
vi.mock(
  '@internal/sql-contract/family-wiring',
  () => import('../../1-core/contract/src/exports/family-wiring'),
);
vi.mock(
  '@internal/sql-contract/validators',
  () => import('../../1-core/contract/src/exports/validators'),
);

const column = { codecId: 'pg/text@1', dataType: 'pg/text', nullable: false, many: false };
const serializer = new TestSqlContractSerializer();
function version2FileWithIndexes(indexes: readonly Record<string, unknown>[]) {
  return {
    formatVersion: 2,
    ...createSqlContract({
      storage: {
        namespaces: {
          [UNBOUND_NAMESPACE_ID]: {
            id: UNBOUND_NAMESPACE_ID,
            entries: {
              table: { gadget: { columns: { id: column }, uniques: [], indexes, foreignKeys: [] } },
            },
          },
        },
      },
    }),
  };
}

function version2FileWithIndexOptions(options: Record<string, string>) {
  return version2FileWithIndexes([
    { name: 'gadget_id_idx', columns: ['id'], unique: false, type: 'btree', options },
  ]);
}

const version2File = version2FileWithIndexes([]);

let namespacesSeen: unknown[];

beforeEach(() => {
  namespacesSeen = [];
  content.splice(0, content.length, {
    version: 2,
    nameIn: ({ storage }) => {
      const namespaces = Object.values(storage.namespaces);
      namespacesSeen.push(...namespaces);
      return namespaces.some(({ entries }) => entries['table']?.['gadget'] !== undefined)
        ? 'the table "gadget"'
        : undefined;
    },
  });
});

describe('content that version 2 added to a SQL contract', () => {
  it('is found by one entry when a contract of class instances is written and when a file is read', () => {
    const contract = serializer.deserializeContract(version2File);
    expect(contract.storage.namespaces[UNBOUND_NAMESPACE_ID]).toBeInstanceOf(TestSqlNamespace);

    const written = serializer.serializeContract(contract);

    expect(written['formatVersion']).toBe(2);
    expect(() => serializer.deserializeContract({ ...written, formatVersion: 1 })).toThrow(
      'is in format version 1 but has content that needs format version 2: the table "gadget".',
    );
  });

  it('is looked for in plain JSON on both sides', () => {
    serializer.serializeContract(serializer.deserializeContract(version2File));
    expect(namespacesSeen.map(isPlainRecord)).toEqual([true, true]);
  });

  it('is looked for in the normal form of storage, on writing and on reading, so empty index options are not found', () => {
    content.splice(0, content.length, {
      version: 2,
      nameIn: ({ storage }) =>
        JSON.stringify(storage.namespaces).includes('"options"') ? 'index options' : undefined,
    });

    const readAsVersion1 = (options: Record<string, string>) =>
      serializer.deserializeContract({
        ...version2FileWithIndexOptions(options),
        formatVersion: 1,
      });
    const versionWritten = (options: Record<string, string>) =>
      serializer.serializeContract(
        serializer.deserializeContract(version2FileWithIndexOptions(options)),
      )['formatVersion'];

    expect(versionWritten({ fillfactor: '70' })).toBe(2);
    expect(versionWritten({})).toBe(1);
    expect(() => readAsVersion1({ fillfactor: '70' })).toThrow('needs format version 2');
    expect(() => readAsVersion1({})).not.toThrow();
  });
});
