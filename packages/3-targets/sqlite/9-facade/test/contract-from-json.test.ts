import { readFileSync } from 'node:fs';
import { coreHash } from '@internal/contract/types';
import { validateContractOnce } from '@internal/contract/validate-once';
import { SqlStorage } from '@internal/sql-contract/types';
import { SqliteContractSerializer } from '@internal/target-sqlite/runtime';
import { sqliteCreateNamespace } from '@internal/target-sqlite/types';
import { createContract } from '@repo/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Contract } from '../../1-target/test/fixtures/sqlite-contract.d';
import fixtureContractJson from '../../1-target/test/fixtures/sqlite-contract.json' with {
  type: 'json',
};
import sqlite from '../src/exports/runtime';
import sqliteStatic, { contractFromJson } from '../src/exports/static';

function freshContractJson(): unknown {
  return structuredClone(fixtureContractJson);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('contractFromJson', () => {
  it('refuses a field whose codec is not its column codec, which a migration snapshot may have, through contractFromJson and a client', () => {
    const json = structuredClone(fixtureContractJson);
    json.domain.namespaces.unbound.models.Post.fields.views.type.codecId = 'sqlite/text@1';

    expect(() => new SqliteContractSerializer().deserializeContract(json)).not.toThrow();
    expect(() => contractFromJson(json)).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VALIDATION_FAILED',
        message: expect.stringContaining(
          'Model "unbound:Post" field "views" has type "sqlite/text@1"',
        ),
      }),
    );
    expect(() => sqliteStatic({ contract: json as unknown as Contract })).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VALIDATION_FAILED',
        message: expect.stringContaining(
          'Model "unbound:Post" field "views" has type "sqlite/text@1"',
        ),
      }),
    );
  });

  it('returns the contract the SQLite serializer hydrates', () => {
    const json = freshContractJson();

    expect(contractFromJson<Contract>(json)).toEqual(
      new SqliteContractSerializer().deserializeContract(json),
    );
  });

  it('throws the structured validation error for invalid JSON', () => {
    expect(() => contractFromJson({ formatVersion: 1, target: 'sqlite' })).toThrow(
      expect.objectContaining({
        name: 'ContractValidationError',
        code: 'CONTRACT.VALIDATION_FAILED',
      }),
    );
  });

  it('refuses a contract written by a newer release, passed to contractFromJson or a client', () => {
    const newer = { ...fixtureContractJson, formatVersion: 2 };
    const refusal = expect.objectContaining({ code: 'CONTRACT.FORMAT_VERSION_NEWER' });
    expect(() => contractFromJson(newer)).toThrow(refusal);
    expect(() => sqliteStatic({ contract: newer as unknown as Contract })).toThrow(refusal);
  });

  it('refuses a stored contract with no format version passed straight to a client', () => {
    const { formatVersion: _, ...withoutVersion } = fixtureContractJson;
    const refusal = expect.objectContaining({ code: 'CONTRACT.FORMAT_VERSION_MISSING' });
    expect(() => sqliteStatic({ contract: withoutVersion as unknown as Contract })).toThrow(
      refusal,
    );
    expect(() => sqlite({ contract: withoutVersion as unknown as Contract })).toThrow(refusal);
  });
});

describe('validating a contract once', () => {
  it('validates a contractFromJson value once for every client built from it', () => {
    const deserialize = vi.spyOn(SqliteContractSerializer.prototype, 'deserializeContract');
    const contract = contractFromJson<Contract>(freshContractJson());

    const clients = [sqlite({ contract }), sqlite({ contract }), sqliteStatic({ contract })];

    expect(deserialize).toHaveBeenCalledTimes(1);
    for (const client of clients) {
      expect(client.contract).toBe(contract);
    }
  });

  it('does not validate the contract of a static entry again', () => {
    const contract = contractFromJson<Contract>(freshContractJson());
    const deserialize = vi.spyOn(SqliteContractSerializer.prototype, 'deserializeContract');

    const db = sqlite({ contract: sqliteStatic({ contract }).contract });

    expect(deserialize).not.toHaveBeenCalled();
    expect(db.contract).toBe(contract);
  });

  it('validates again a contract that another validator of the same target recorded', () => {
    const recordedByAnother = validateContractOnce(freshContractJson(), 'sqlite', (input) =>
      new SqliteContractSerializer().deserializeContract<Contract>(input),
    );
    const deserialize = vi.spyOn(SqliteContractSerializer.prototype, 'deserializeContract');

    sqlite({ contract: recordedByAnother });

    expect(deserialize).toHaveBeenCalledTimes(1);
  });

  it('validates a TypeScript-authored contract once, and the contract a client holds not again', () => {
    const deserialize = vi.spyOn(SqliteContractSerializer.prototype, 'deserializeContract');
    const authored = createContract<SqlStorage>({
      target: 'sqlite',
      storage: new SqlStorage({
        storageHash: coreHash('sqlite-validate-once-test'),
        namespaces: {
          unbound: sqliteCreateNamespace({ id: 'unbound', entries: { table: {} } }),
        },
      }),
    });

    const first = sqlite({ contract: authored });
    const second = sqlite({ contract: authored });
    sqliteStatic({ contract: first.contract });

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

describe('the saved version 1 contract behind the SQL hash tests', () => {
  it.each(['sqlite'])('reads %s.json, and prints it back with the same content', (name) => {
    const saved: unknown = JSON.parse(
      readFileSync(
        new URL(
          `../../../../2-sql-family/1-core/contract/test/fixtures/hash-rules/${name}.json`,
          import.meta.url,
        ),
        'utf8',
      ),
    );
    const printed = new SqliteContractSerializer().serializeContract(contractFromJson(saved));
    expect(withoutWrittenDefaults(printed)).toEqual(withoutWrittenDefaults(saved));
  });
});
