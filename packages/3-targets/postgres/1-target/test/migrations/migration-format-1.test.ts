import { readFileSync } from 'node:fs';
import { computeMigrationHash } from '@internal/migration-tools/hash';
import { parseMigrationMetadataDocument } from '@internal/migration-tools/metadata';
import type { MigrationOps } from '@internal/migration-tools/package';
import { describe, expect, it } from 'vitest';
import { readPostgresOperations } from '../../src/core/migrations/read-operations';

function savedFile(name: string): unknown {
  return JSON.parse(
    readFileSync(
      new URL(`../fixtures/migration-format-1/20260422T0720_initial/${name}`, import.meta.url),
      'utf8',
    ),
  );
}

describe('a saved version 1 PostgreSQL migration', () => {
  const metadata = parseMigrationMetadataDocument(
    savedFile('migration.json'),
    'migration.json',
  ).assertOk();
  const ops = savedFile('ops.json') as MigrationOps;

  it('reads every operation as it was written', () => {
    expect(readPostgresOperations(ops)).toEqual(ops);
  });

  it('keeps the migration hash it records', () => {
    expect({
      recorded: metadata.migrationHash,
      computed: computeMigrationHash(metadata, ops),
    }).toEqual({
      recorded: 'd0995a363a6698f4550f55f195803255432b2afe19bf47646b37f0251364b698',
      computed: 'd0995a363a6698f4550f55f195803255432b2afe19bf47646b37f0251364b698',
    });
  });
});
