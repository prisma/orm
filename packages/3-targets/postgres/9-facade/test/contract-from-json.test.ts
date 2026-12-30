import { readFileSync } from 'node:fs';
import { validateContractOnce } from '@internal/contract/validate-once';
import type { SqlStorage } from '@internal/sql-contract/types';
import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { createContract } from '@repo/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import postgres from '../src/exports/runtime';
import postgresServerless from '../src/exports/serverless';
import postgresStatic, { contractFromJson } from '../src/exports/static';
import type { Contract } from './fixtures/generated/contract.d';
import fixtureContractJson from './fixtures/generated/contract.json' with { type: 'json' };

function freshContractJson(): unknown {
  return structuredClone(fixtureContractJson);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('contractFromJson', () => {
  it('returns the contract the Postgres serializer hydrates', () => {
    const json = freshContractJson();

    expect(contractFromJson<Contract>(json)).toEqual(
      new PostgresContractSerializer().deserializeContract(json),
    );
  });

  it('refuses a field whose codec is not its column codec, which a migration snapshot may have, through contractFromJson and a client', () => {
    const json = structuredClone(fixtureContractJson);
    json.domain.namespaces.public.models.Post.fields.views.type.codecId = 'pg/text@1';

    expect(() => new PostgresContractSerializer().deserializeContract(json)).not.toThrow();
    expect(() => contractFromJson(json)).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VALIDATION_FAILED',
        message: expect.stringContaining('Model "public:Post" field "views" has type "pg/text@1"'),
      }),
    );
    expect(() => postgresStatic({ contract: json as unknown as Contract })).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VALIDATION_FAILED',
        message: expect.stringContaining('Model "public:Post" field "views" has type "pg/text@1"'),
      }),
    );
  });

  it('throws the structured validation error for invalid JSON', () => {
    expect(() => contractFromJson({ formatVersion: 1, target: 'postgres' })).toThrow(
      expect.objectContaining({
        name: 'ContractValidationError',
        code: 'CONTRACT.VALIDATION_FAILED',
      }),
    );
  });

  it('refuses a contract written by a newer release, before reading anything else', () => {
    expect(() => contractFromJson({ formatVersion: 2, target: 'postgres' })).toThrow(
      expect.objectContaining({ code: 'CONTRACT.FORMAT_VERSION_NEWER' }),
    );
  });

  it('refuses a contract a release candidate wrote, passed to contractFromJson or a client', () => {
    const { formatVersion: _, ...rest } = fixtureContractJson;
    const releaseCandidate = { schemaVersion: '1', ...rest };
    const refusal = expect.objectContaining({ code: 'CONTRACT.FORMAT_VERSION_MISSING' });
    expect(() => contractFromJson<Contract>(releaseCandidate)).toThrow(refusal);
    expect(() => postgresStatic({ contract: releaseCandidate as unknown as Contract })).toThrow(
      refusal,
    );
  });

  it('refuses a newer contract passed straight to a client', () => {
    expect(() =>
      postgresStatic({
        contract: { formatVersion: 2, target: 'postgres' } as unknown as Contract,
      }),
    ).toThrow(expect.objectContaining({ code: 'CONTRACT.FORMAT_VERSION_NEWER' }));
  });

  it('refuses a stored contract with no format version passed straight to a client', () => {
    const { formatVersion: _, ...withoutVersion } = fixtureContractJson;
    expect(() => postgresStatic({ contract: withoutVersion as unknown as Contract })).toThrow(
      expect.objectContaining({ code: 'CONTRACT.FORMAT_VERSION_MISSING' }),
    );
    expect(() => postgres({ contract: withoutVersion as unknown as Contract })).toThrow(
      expect.objectContaining({ code: 'CONTRACT.FORMAT_VERSION_MISSING' }),
    );
  });
});

describe('validating a contract once', () => {
  it('validates a contractFromJson value once for every client built from it', () => {
    const deserialize = vi.spyOn(PostgresContractSerializer.prototype, 'deserializeContract');
    const contract = contractFromJson<Contract>(freshContractJson());

    const clients = [
      postgres({ contract }),
      postgres({ contract }),
      postgresServerless({ contract }),
      postgresStatic({ contract }),
    ];

    expect(deserialize).toHaveBeenCalledTimes(1);
    for (const client of clients) {
      expect(client.contract).toBe(contract);
    }
  });

  it('does not validate the contract of a static entry again', () => {
    const deserialize = vi.spyOn(PostgresContractSerializer.prototype, 'deserializeContract');
    const authored = createContract<SqlStorage>();

    const staticContext = postgresStatic({ contract: authored });
    const db = postgres({ contract: staticContext.contract });

    expect(deserialize).toHaveBeenCalledTimes(1);
    expect(db.contract).toBe(staticContext.contract);
  });

  it('validates again a contract that another validator of the same target recorded', () => {
    const json = freshContractJson();
    const recordedByAnother = validateContractOnce(json, 'postgres', (input) =>
      new PostgresContractSerializer().deserializeContract<Contract>(input),
    );
    const deserialize = vi.spyOn(PostgresContractSerializer.prototype, 'deserializeContract');

    postgres({ contract: recordedByAnother });

    expect(deserialize).toHaveBeenCalledTimes(1);
  });

  it('returns a frozen contract', () => {
    expect(Object.isFrozen(contractFromJson<Contract>(freshContractJson()))).toBe(true);
  });

  it('validates a TypeScript-authored contract once, and the contract a client holds not again', () => {
    const deserialize = vi.spyOn(PostgresContractSerializer.prototype, 'deserializeContract');
    const authored = createContract<SqlStorage>();

    const first = postgres({ contract: authored });
    const second = postgres({ contract: authored });
    postgresStatic({ contract: first.contract });

    expect(deserialize).toHaveBeenCalledTimes(1);
    expect(second.contract).toBe(first.contract);
  });
});

function withoutWrittenDefaults(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutWrittenDefaults);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key, entry]) => key !== '_generated' && !(key === 'many' && entry === false))
      .map(([key, entry]) => [key, withoutWrittenDefaults(entry)]),
  );
}

describe('the saved version 1 contracts behind the SQL hash tests', () => {
  it.each(['postgres', 'postgres-many-constructs'])(
    'reads %s.json, and prints it back with the same content',
    (name) => {
      const saved: unknown = JSON.parse(
        readFileSync(
          new URL(
            `../../../../2-sql-family/1-core/contract/test/fixtures/hash-rules/${name}.json`,
            import.meta.url,
          ),
          'utf8',
        ),
      );
      const printed = new PostgresContractSerializer().serializeContract(contractFromJson(saved));
      expect(withoutWrittenDefaults(printed)).toEqual(withoutWrittenDefaults(saved));
    },
  );
});
