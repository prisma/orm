import { readFileSync } from 'node:fs';
import { computeMigrationHash } from '@internal/migration-tools/hash';
import { parseMigrationMetadataDocument } from '@internal/migration-tools/metadata';
import type { MigrationOps } from '@internal/migration-tools/package';
import { describe, expect, it } from 'vitest';
import {
  deserializeMongoOps,
  serializeMongoOps,
} from '../src/core/migrations/mongo-ops-serializer';

function savedFile(migration: string, name: string): unknown {
  return JSON.parse(
    readFileSync(
      new URL(`fixtures/migration-format-1/${migration}/${name}`, import.meta.url),
      'utf8',
    ),
  );
}

describe.each([
  ['20260513T0505_initial', '216ba2bcb82c9d2d06d2cd669114478921e44d540d7cc5c101805b43f3c8e214'],
  [
    '20260513T0508_backfill_product_status',
    '4ff13187974558e1d3b35619d9d934d6c7dbc8d5c0e14cd979b1c7d810ef5e3a',
  ],
])('the saved version 1 MongoDB migration %s', (migration, migrationHash) => {
  const metadata = parseMigrationMetadataDocument(
    savedFile(migration, 'migration.json'),
    'migration.json',
  ).assertOk();
  const ops = savedFile(migration, 'ops.json') as MigrationOps;

  it('reads every operation, and prints it back as it was written', () => {
    expect(JSON.parse(serializeMongoOps(deserializeMongoOps(ops)))).toEqual(ops);
  });

  it('keeps the migration hash it records', () => {
    expect({
      recorded: metadata.migrationHash,
      computed: computeMigrationHash(metadata, ops),
    }).toEqual({ recorded: migrationHash, computed: migrationHash });
  });
});
