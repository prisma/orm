import { readFileSync } from 'node:fs';
import { MysqlContractSerializer } from '@internal/target-mysql/runtime';
import { describe, expect, it } from 'vitest';
import mysql from '../src/exports/runtime';
import mysqlStatic, { contractFromJson } from '../src/exports/static';
import type { Contract } from './fixtures/generated/contract.d';
import fixtureContractJson from './fixtures/generated/contract.json' with { type: 'json' };

describe('a MySQL contract.json the application loads', () => {
  it('refuses a field whose codec is not its column codec, which a migration snapshot may have, through contractFromJson and a client', () => {
    const json = structuredClone(fixtureContractJson);
    json.domain.namespaces.unbound.models.Post.fields.authorId.type.codecId = 'mysql/datetime@1';

    expect(() => new MysqlContractSerializer().deserializeContract(json)).not.toThrow();
    expect(() => contractFromJson(json)).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VALIDATION_FAILED',
        message: expect.stringContaining(
          'Model "unbound:Post" field "authorId" has type "mysql/datetime@1"',
        ),
      }),
    );
    expect(() => mysqlStatic({ contract: json as unknown as Contract })).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VALIDATION_FAILED',
        message: expect.stringContaining(
          'Model "unbound:Post" field "authorId" has type "mysql/datetime@1"',
        ),
      }),
    );
  });
});

describe('a MySQL contract and its format version', () => {
  it('reads a contract file in a format version it knows', () => {
    expect(contractFromJson<Contract>(structuredClone(fixtureContractJson)).target).toBe('mysql');
  });

  it('refuses a contract written by a newer release, passed to contractFromJson or a client', () => {
    const newer = { ...fixtureContractJson, formatVersion: 2 };
    const refusal = expect.objectContaining({ code: 'CONTRACT.FORMAT_VERSION_NEWER' });
    expect(() => contractFromJson(newer)).toThrow(refusal);
    expect(() => mysqlStatic({ contract: newer as unknown as Contract })).toThrow(refusal);
  });

  it('refuses a contract a release candidate wrote', () => {
    const { formatVersion: _, ...rest } = fixtureContractJson;
    expect(() => contractFromJson<Contract>({ schemaVersion: '1', ...rest })).toThrow(
      expect.objectContaining({ code: 'CONTRACT.FORMAT_VERSION_MISSING' }),
    );
  });

  it('refuses a stored contract with no format version passed straight to a client', () => {
    const { formatVersion: _, ...withoutVersion } = fixtureContractJson;
    const refusal = expect.objectContaining({ code: 'CONTRACT.FORMAT_VERSION_MISSING' });
    expect(() => mysqlStatic({ contract: withoutVersion as unknown as Contract })).toThrow(refusal);
    expect(() => mysql({ contract: withoutVersion as unknown as Contract })).toThrow(refusal);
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
  it.each(['mysql'])('reads %s.json, and prints it back with the same content', (name) => {
    const saved: unknown = JSON.parse(
      readFileSync(
        new URL(
          `../../../../../2-sql-family/1-core/contract/test/fixtures/hash-rules/${name}.json`,
          import.meta.url,
        ),
        'utf8',
      ),
    );
    const printed = new MysqlContractSerializer().serializeContract(contractFromJson(saved));
    expect(withoutWrittenDefaults(printed)).toEqual(withoutWrittenDefaults(saved));
  });
});
