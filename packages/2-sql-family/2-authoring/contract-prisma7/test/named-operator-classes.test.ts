import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { prisma7PostgresBinding } from '@internal/target-postgres/prisma7-binding';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  fileURLToPath(new URL('./fixtures/index-opclass-named/migration.sql', import.meta.url)),
  'utf8',
);

describe("Prisma 7's named operator classes on Postgres", () => {
  it('are the classes prisma@7.10.0 writes, for every name', () => {
    const written = Object.fromEntries(
      [...migration.matchAll(/CREATE INDEX "(\w+)" ON "T" USING \w+ \("\w+" (\w+)\)/g)].map(
        ([, name, operatorClass]) => [name, operatorClass],
      ),
    );
    expect(Object.keys(written)).toHaveLength(56);
    expect(prisma7PostgresBinding.operatorClasses.named).toEqual(written);
  });
});
