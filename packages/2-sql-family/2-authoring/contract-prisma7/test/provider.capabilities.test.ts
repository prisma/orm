import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import {
  rebuildOfSourceGivenNoCapabilities,
  sourceGivenCapabilities,
} from '@internal/sql-contract-psl/provider';
import { prisma7PostgresBinding } from '@internal/target-postgres/prisma7-binding';
import { join } from 'pathe';
import { afterEach, describe, expect, it } from 'vitest';
import { prisma7Contract } from '../src/provider';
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

async function capabilitiesWith(capabilities?: readonly string[]) {
  const schemaPath = schemaFile();
  const result = await prisma7Contract(schemaPath, {
    binding: prisma7PostgresBinding,
    ...(capabilities === undefined ? {} : { requiredCapabilities: capabilities }),
  }).source.load(postgresSourceContext([schemaPath]));
  if (!result.ok) throw new Error(result.failure.summary);
  return result.value.requiredCapabilities;
}

describe('prisma7Contract capabilities', () => {
  it('builds the contract with the capabilities it is given, and none of the stack', async () => {
    expect({
      without: await capabilitiesWith(),
      given: await capabilitiesWith(['db.mergeReturning', 'conn.interactiveTransactions']),
    }).toEqual({ without: [], given: ['conn.interactiveTransactions', 'db.mergeReturning'] });
  });
});

describe('the record of sources given capabilities', () => {
  it.each([
    ['no requiredCapabilities option', undefined, false],
    ['a list', ['db.returning'], true],
  ])('records whether a source was given %s', (_, capabilities, recorded) => {
    const { source } = prisma7Contract('schema.prisma', {
      binding: prisma7PostgresBinding,
      ...(capabilities === undefined ? {} : { requiredCapabilities: capabilities }),
    });

    expect(sourceGivenCapabilities(source)).toBe(recorded);
  });
});

describe('the record of sources given no capabilities', () => {
  it.each([
    ['no requiredCapabilities option', undefined, true],
    ['an empty list', [], false],
  ])('records a source given %s: %s', (_, capabilities, recorded) => {
    const { source } = prisma7Contract('schema.prisma', {
      binding: prisma7PostgresBinding,
      ...(capabilities === undefined ? {} : { requiredCapabilities: capabilities }),
    });

    expect(rebuildOfSourceGivenNoCapabilities(source) !== undefined).toBe(recorded);
  });

  it('records how to build the source again with a list, since a Prisma 7 schema has no block', async () => {
    const schemaPath = schemaFile();
    const { source } = prisma7Contract(schemaPath, { binding: prisma7PostgresBinding });
    const rebuild = rebuildOfSourceGivenNoCapabilities(source);
    if (rebuild?.kind !== 'list') throw new Error('expected the source to be recorded with a list');
    const result = await rebuild
      .rebuild(['db.returning'])
      .source.load(postgresSourceContext([schemaPath]));
    if (!result.ok) throw new Error(result.failure.summary);
    expect(result.value.requiredCapabilities).toEqual(['db.returning']);
  });
});
