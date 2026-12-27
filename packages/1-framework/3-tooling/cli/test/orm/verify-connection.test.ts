import type { PrismaConfig } from '@internal/config/config-types';
import { describe, expect, it } from 'vitest';
import { requireVerifyConnection, verificationThrow } from '../../src/orm/db/verification';

function configWith(connection: unknown): PrismaConfig {
  return { db: { connection }, driver: {} } as unknown as PrismaConfig;
}

describe('the connection db verify and db sign take', () => {
  it('is the connection object the config gives, passed on as it is', () => {
    const connection = { url: 'postgres://app@db.example.com/app', password: async () => 'token' };

    expect(
      requireVerifyConnection({
        config: configWith(connection),
        db: undefined,
        commandLine: 'db verify',
        retryCommand: '{bin} db verify --db <url>',
      }),
    ).toEqual({ ok: true, value: connection });
  });

  it('is required when the config gives none or an empty string', () => {
    for (const connection of [undefined, '']) {
      expect(
        requireVerifyConnection({
          config: configWith(connection),
          db: undefined,
          commandLine: 'db verify',
          retryCommand: '{bin} db verify --db <url>',
        }),
      ).toMatchObject({ ok: false, failure: { code: 'CONFIG.DB_CONNECTION_REQUIRED' } });
    }
  });

  it('reports a failure with a connection object as it reports one with a string', () => {
    const error = new Error('connection refused');

    expect(
      verificationThrow({ error, commandLine: 'db verify', connection: { url: 'postgres://db' } })
        .message,
    ).toBe(
      verificationThrow({ error, commandLine: 'db verify', connection: 'postgres://other' })
        .message,
    );
  });
});
