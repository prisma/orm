import { isStructuredError } from '@internal/utils/structured-error';
import { describe, expect, it } from 'vitest';
import { parseContractSignatureRow } from '../src/core/verify';

describe('signature parser', () => {
  it('parses valid signature row with all fields', () => {
    const row = {
      core_hash: 'abc123',
      profile_hash: 'def456',
      updated_at: new Date('2024-01-01T00:00:00Z'),
      invariants: ['alpha', 'beta'],
    };

    const result = parseContractSignatureRow(row);

    expect(result).toEqual({
      storageHash: 'abc123',
      profileHash: 'def456',
      updatedAt: new Date('2024-01-01T00:00:00Z'),
      invariants: ['alpha', 'beta'],
    });
  });

  it('keeps only the signature fields of a row carrying other columns', () => {
    const row = {
      core_hash: 'abc123',
      profile_hash: 'def456',
      updated_at: new Date('2024-01-01T00:00:00Z'),
      contract_json: { target: 'postgres' },
      canonical_version: 1,
      app_tag: 'my-app',
      meta: { key: 'value' },
      invariants: [],
    };

    expect(parseContractSignatureRow(row)).toEqual({
      storageHash: 'abc123',
      profileHash: 'def456',
      updatedAt: new Date('2024-01-01T00:00:00Z'),
      invariants: [],
    });
  });

  it('parses signature row with minimal fields', () => {
    const row = {
      core_hash: 'abc123',
      profile_hash: 'def456',
      invariants: [],
    };

    const result = parseContractSignatureRow(row);

    expect(result).toEqual({
      storageHash: 'abc123',
      profileHash: 'def456',
      updatedAt: expect.any(Date),
      invariants: [],
    });
  });

  it('parses updated_at as string', () => {
    const row = {
      core_hash: 'abc123',
      profile_hash: 'def456',
      updated_at: '2024-01-01T00:00:00Z',
      invariants: [],
    };

    const result = parseContractSignatureRow(row);

    expect(result.updatedAt).toEqual(new Date('2024-01-01T00:00:00Z'));
  });

  it('raises CONTRACT.SIGNATURE_ROW_CORRUPT for an invalid row', () => {
    const row = {
      core_hash: 123,
      profile_hash: 'def456',
    };

    const error = (() => {
      try {
        parseContractSignatureRow(row);
        return undefined;
      } catch (err) {
        return err;
      }
    })();
    expect(isStructuredError(error)).toBe(true);
    expect(error).toMatchObject({
      code: 'CONTRACT.SIGNATURE_ROW_CORRUPT',
      message: expect.stringContaining('Invalid contract signature row'),
    });
  });

  it('offers db sign as a choice, because it does not know the --db and --config of the run', () => {
    const error = (() => {
      try {
        parseContractSignatureRow({ core_hash: 123, profile_hash: 'def456' });
        return undefined;
      } catch (err) {
        return err;
      }
    })();

    expect(error).toMatchObject({
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'Re-sign the database with `{bin} db sign`, and the --db and --config that you gave, if any',
        },
        {
          kind: 'user-choice',
          label: 'Or repair the signature table by hand',
          reason: expect.stringContaining('core_hash'),
        },
      ],
    });
  });

  it('throws error for missing required fields', () => {
    const row = {
      profile_hash: 'def456',
      // Missing core_hash
    };

    expect(() => parseContractSignatureRow(row)).toThrow('Invalid contract signature row');
  });

  it('throws when invariants is missing (DDL guarantees the column is not null)', () => {
    // The column ships `not null default '{}'`; a row missing the field
    // signals storage corruption or a schema downgrade — don't silently
    // coerce to [].
    const row = {
      core_hash: 'abc123',
      profile_hash: 'def456',
    };

    expect(() => parseContractSignatureRow(row)).toThrow('Invalid contract signature row');
  });

  it('throws when invariants is null (column is non-nullable)', () => {
    // Same rationale as the missing-field case: a NULL would only appear
    // under storage corruption.
    const row = {
      core_hash: 'abc123',
      profile_hash: 'def456',
      invariants: null,
    };

    expect(() => parseContractSignatureRow(row)).toThrow('Invalid contract signature row');
  });
});
