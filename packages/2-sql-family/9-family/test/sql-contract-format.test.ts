import { UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { createSqlContract } from '@repo/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TestSqlContractSerializer } from './test-sql-contract-serializer';

const formatVersion = vi.hoisted((): { needed: 1 | 2 } => ({ needed: 1 }));
vi.mock('@internal/sql-contract/family-wiring', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@internal/sql-contract/family-wiring')>()),
  sqlContractFormatVersion: () => formatVersion.needed,
}));

afterEach(() => {
  formatVersion.needed = 1;
});

const serializer = new TestSqlContractSerializer();

const printed = serializer.serializeContract(
  serializer.deserializeContract({
    formatVersion: 1,
    ...createSqlContract({
      storage: {
        namespaces: {
          [UNBOUND_NAMESPACE_ID]: { id: UNBOUND_NAMESPACE_ID, entries: { table: {} } },
        },
      },
    }),
  }),
);

function refusal(document: unknown): unknown {
  try {
    serializer.deserializeContract(document);
  } catch (error) {
    return error;
  }
  throw new Error('expected the contract to be refused');
}

describe('SQL contract file format', () => {
  it('prints the format version first', () => {
    expect(Object.keys(printed)[0]).toBe('formatVersion');
    expect(printed['formatVersion']).toBe(1);
  });

  it('parses what it prints into the same contract', () => {
    const parsed = serializer.deserializeContract(printed);
    expect(parsed).not.toHaveProperty('formatVersion');
    expect(JSON.parse(JSON.stringify(serializer.serializeContract(parsed)))).toEqual(
      JSON.parse(JSON.stringify(printed)),
    );
  });

  it('reads a version 2 file into the same contract, and writes it as version 1 when it needs no more', () => {
    const parsed = serializer.deserializeContract({ ...printed, formatVersion: 2 });
    expect(parsed).toEqual(serializer.deserializeContract(printed));
    expect(serializer.serializeContract(parsed)).toEqual(printed);
  });

  it('writes the version the contract needs', () => {
    const contract = serializer.deserializeContract(printed);
    formatVersion.needed = 2;
    expect(serializer.serializeContract(contract)).toEqual({ ...printed, formatVersion: 2 });
  });

  it('refuses a file written by a newer release', () => {
    expect(refusal({ ...printed, formatVersion: 3 })).toMatchObject({
      code: 'CONTRACT.FORMAT_VERSION_NEWER',
    });
  });

  it('refuses a file with no format version', () => {
    const { formatVersion: _, ...withoutVersion } = printed;
    expect(refusal(withoutVersion)).toMatchObject({ code: 'CONTRACT.FORMAT_VERSION_MISSING' });
  });

  it('refuses a file a release candidate wrote, with schemaVersion, advising the upgrade instructions', () => {
    const { formatVersion: _, ...withoutVersion } = printed;
    expect(refusal({ schemaVersion: '1', ...withoutVersion })).toMatchObject({
      code: 'CONTRACT.FORMAT_VERSION_MISSING',
      fix: expect.stringMatching(/^A pre-release of Prisma 8 wrote this file\./),
    });
  });

  it('refuses a file with neither formatVersion nor schemaVersion', () => {
    const { formatVersion: _, ...withoutVersion } = printed;
    expect(refusal(withoutVersion)).toMatchObject({ code: 'CONTRACT.FORMAT_VERSION_MISSING' });
  });

  it('refuses a field it does not know', () => {
    expect(refusal({ ...printed, unknownField: true })).toMatchObject({
      code: 'CONTRACT.VALIDATION_FAILED',
    });
  });
});
