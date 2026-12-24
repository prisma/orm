import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  CONTRACT_FORMAT,
  CONTRACT_FORMAT_VERSIONS_READ,
  convertContractDocument,
  NEWEST_CONTRACT_FORMAT_VERSION,
  readStoredDocument,
  type StoredDocument,
  type StoredFormat,
} from '../src/format-version';

function caught(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error('expected the call to throw');
}

describe('readStoredDocument', () => {
  const format: StoredFormat<readonly [1, 2, 3]> = {
    kind: 'migration',
    versions: [1, 2, 3],
    conversions: {
      2: (document) => ({ ...document, formatVersion: 2, steps: ['to 2'] }),
      3: (document) => ({
        ...document,
        formatVersion: 3,
        steps: [...(Array.isArray(document['steps']) ? document['steps'] : []), 'to 3'],
      }),
    },
  };

  it('returns the newest version as its type', () => {
    expectTypeOf(readStoredDocument({ formatVersion: 3 }, format).formatVersion).toEqualTypeOf<3>();
  });

  it('converts a document one version at a time up to the newest', () => {
    expect(readStoredDocument({ formatVersion: 1, a: 1 }, format)).toEqual({
      formatVersion: 3,
      document: { formatVersion: 3, a: 1, steps: ['to 2', 'to 3'] },
    });
  });

  it('runs only the conversions after the version on disk', () => {
    expect(readStoredDocument({ formatVersion: 2, steps: [] }, format).document).toEqual({
      formatVersion: 3,
      steps: ['to 3'],
    });
  });

  it('returns a document in the newest version as it is', () => {
    const document = { formatVersion: 3, a: 1 };
    expect(readStoredDocument(document, format)).toEqual({ formatVersion: 3, document });
  });

  it('refuses a version it does not know before converting anything, naming the file', () => {
    expect(
      caught(() => readStoredDocument({ formatVersion: 4 }, format, { path: '/m.json' })),
    ).toMatchObject({ code: 'MIGRATION.FORMAT_VERSION_NEWER', where: { path: '/m.json' } });
  });
});

describe('a stored format with a version and no conversion into it', () => {
  it('does not type-check', () => {
    const convert = (document: StoredDocument) => document;
    // @ts-expect-error a conversion into each version after the oldest is required
    const missing: StoredFormat<readonly [1, 2]>['conversions'] = {};
    // @ts-expect-error the oldest version has no conversion into it
    const intoOldest: StoredFormat<readonly [1]>['conversions'] = { 1: convert };
    expect([missing, intoOldest]).toHaveLength(2);
  });

  it('is a bug in Prisma, reported as an internal error', () => {
    const format = {
      kind: 'ref',
      versions: [1, 2],
      conversions: {},
    } as unknown as StoredFormat<readonly [1, 2]>;
    expect(caught(() => readStoredDocument({ formatVersion: 1 }, format))).toMatchObject({
      name: 'InvariantError',
      message: 'No conversion to ref format version 2',
    });
  });
});

describe('the published contract versions that 8.0 families use', () => {
  it('stay at version 1 while version 2 is read', () => {
    expect(() => convertContractDocument({ formatVersion: 2 })).not.toThrow();
    expect(CONTRACT_FORMAT_VERSIONS_READ).toEqual([1]);
    expect(NEWEST_CONTRACT_FORMAT_VERSION).toBe(1);
  });

  it('give version 1 for a version 1 contract, and refuse version 2 as written by a newer release', () => {
    expect(readStoredDocument({ formatVersion: 1 }, CONTRACT_FORMAT).formatVersion).toBe(1);
    expect(caught(() => readStoredDocument({ formatVersion: 2 }, CONTRACT_FORMAT))).toMatchObject({
      code: 'CONTRACT.FORMAT_VERSION_NEWER',
    });
  });
});

describe('convertContractDocument', () => {
  it.each([1, 2])(
    'returns a version %i contract as it is, with its own version',
    (formatVersion) => {
      const document = { formatVersion, targetFamily: 'sql', storage: {} };
      expect(convertContractDocument(document)).toBe(document);
    },
  );

  it('refuses a version 3 contract as written by a newer release', () => {
    expect(caught(() => convertContractDocument({ formatVersion: 3 }))).toMatchObject({
      code: 'CONTRACT.FORMAT_VERSION_NEWER',
      why: 'It is in format version 3, and this release of Prisma reads format versions 1, 2 only.',
    });
  });

  it('refuses a contract with neither version field, naming the file and the extension', () => {
    expect(
      caught(() =>
        convertContractDocument(
          { targetFamily: 'sql' },
          { path: 'contract.json', bundledIn: 'vectors' },
        ),
      ),
    ).toMatchObject({
      code: 'CONTRACT.FORMAT_VERSION_MISSING',
      meta: { path: 'contract.json', bundledIn: 'vectors' },
    });
  });
});
