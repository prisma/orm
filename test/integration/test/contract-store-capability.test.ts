import type { PrismaConfig } from '@internal/config/config-types';
import { createControlStack, hasContractStore } from '@internal/framework-components/control';
import { defineConfig as mysqlConfig } from '@internal/mysql/config';
import { defineConfig as postgresConfig } from '@internal/postgres/config';
import { defineConfig as sqliteConfig } from '@internal/sqlite/config';
import { describe, expect, it } from 'vitest';

function keepsContractStore(config: PrismaConfig<'sql', string>): boolean {
  return hasContractStore(config.family.create(createControlStack(config)));
}

describe('which families keep a contract store', () => {
  it('is PostgreSQL only, among the SQL targets', () => {
    expect({
      postgres: keepsContractStore(postgresConfig({ contract: './contract.ts' })),
      sqlite: keepsContractStore(sqliteConfig({ contract: './contract.ts' })),
      mysql: keepsContractStore(mysqlConfig({ contract: './contract.ts' })),
    }).toEqual({ postgres: true, sqlite: false, mysql: false });
  });
});
