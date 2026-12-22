import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { prisma7PostgresBinding } from '@internal/target-postgres/prisma7-binding';
import { join } from 'pathe';
import { afterEach, describe, expect, it } from 'vitest';
import { type Prisma7ContractOptions, prisma7Contract } from '../src/provider';
import { postgresSourceContext } from './support';

const scratchRoot = join(import.meta.dirname, '..', '.vitest', 'scratch');
const scratchDirs: string[] = [];

afterEach(() => {
  for (const dir of scratchDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function schemaFile(): string {
  mkdirSync(scratchRoot, { recursive: true });
  const dir = mkdtempSync(join(scratchRoot, 'provider-capabilities-'));
  scratchDirs.push(dir);
  const schemaPath = join(dir, 'schema.prisma');
  writeFileSync(
    schemaPath,
    'datasource db {\n  provider = "postgresql"\n}\nmodel User {\n  id Int @id\n}\n',
  );
  return schemaPath;
}

async function capabilitiesWith(requiredCapabilities: readonly string[]) {
  const schemaPath = schemaFile();
  const result = await prisma7Contract(schemaPath, {
    binding: prisma7PostgresBinding,
    requiredCapabilities,
  }).source.load(postgresSourceContext([schemaPath]));
  if (!result.ok) throw new Error(result.failure.summary);
  return result.value.requiredCapabilities;
}

describe('prisma7Contract capabilities', () => {
  it('builds the contract with the capabilities it is given, and none of the stack', async () => {
    expect(await capabilitiesWith(['db.mergeReturning', 'conn.interactiveTransactions'])).toEqual([
      'conn.interactiveTransactions',
      'db.mergeReturning',
    ]);
  });

  it('accepts an explicit empty list, which says that the contract requires nothing', async () => {
    expect(await capabilitiesWith([])).toEqual([]);
  });

  it('refuses a source given no list, naming where to write it', () => {
    const withoutList: Omit<Prisma7ContractOptions, 'requiredCapabilities'> = {
      binding: prisma7PostgresBinding,
    };

    // @ts-expect-error The list is required.
    expect(() => prisma7Contract('prisma/schema.prisma', withoutList)).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.ARGUMENT_INVALID',
        message:
          "State the capabilities your contract requires in requiredCapabilities in the options of prisma7Contract('prisma/schema.prisma'). The list is missing.",
      }),
    );
  });
});
