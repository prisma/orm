import { describe, expect, it } from 'vitest';
import mariadbStatic, { contractFromJson } from '../src/exports/static';
import fixtureContractJson from './fixtures/generated/contract.json' with { type: 'json' };

describe('a MariaDB contract.json the application loads', () => {
  it('is read when it is valid', () => {
    expect(contractFromJson(structuredClone(fixtureContractJson)).target).toBe('mariadb');
  });

  it('refuses a field whose codec is not its column codec, which a migration snapshot may have, through contractFromJson and a client', () => {
    const json = structuredClone(fixtureContractJson);
    json.domain.namespaces.unbound.models.Post.fields.authorId.type.codecId = 'mysql/datetime@1';

    expect(() => contractFromJson(json)).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VALIDATION_FAILED',
        message: expect.stringContaining(
          'Model "unbound:Post" field "authorId" has type "mysql/datetime@1"',
        ),
      }),
    );
    expect(() =>
      mariadbStatic({
        contract: json as unknown as Parameters<typeof mariadbStatic>[0]['contract'],
      }),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VALIDATION_FAILED',
        message: expect.stringContaining(
          'Model "unbound:Post" field "authorId" has type "mysql/datetime@1"',
        ),
      }),
    );
  });
});
