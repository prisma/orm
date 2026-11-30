import { describe, expect, it } from 'vitest';
import { migrationMetadataV1FromV0 } from '../../src/formats/migration-metadata/v1';
import {
  parseMigrationMetadataDocument,
  printMigrationMetadataDocument,
} from '../../src/formats/migration-metadata/versions';
import type { MigrationMetadata } from '../../src/metadata';

const metadata: MigrationMetadata = {
  from: null,
  to: 'a'.repeat(64),
  migrationHash: 'b'.repeat(64),
  providedInvariants: ['backfill-users'],
  createdAt: '2026-11-24T00:00:00.000Z',
};

function caught(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error('expected the call to throw');
}

describe('migration.json format version 1', () => {
  it('reads a version 1 file as this release writes it', () => {
    const written = {
      formatVersion: 1,
      from: 'f8cf5ef0c56e27d5cb0245a1f69c315ae41e90e54e5db7c2ac38eca8f5affd6c',
      to: 'de4f79d3dfca7c6e2e7b4f66347328fa6786b19678248e875af1be8f9f709a0a',
      providedInvariants: [],
      createdAt: '2026-10-16T10:18:30.655Z',
      migrationHash: 'ceaf4285a524b15776856a128137c9e6c66f4c9fd1c68a9118bfbf4ead9fb247',
    };
    expect(parseMigrationMetadataDocument(written, '/m/migration.json').assertOk()).toEqual({
      from: 'f8cf5ef0c56e27d5cb0245a1f69c315ae41e90e54e5db7c2ac38eca8f5affd6c',
      to: 'de4f79d3dfca7c6e2e7b4f66347328fa6786b19678248e875af1be8f9f709a0a',
      migrationHash: 'ceaf4285a524b15776856a128137c9e6c66f4c9fd1c68a9118bfbf4ead9fb247',
      providedInvariants: [],
      createdAt: '2026-10-16T10:18:30.655Z',
    });
  });

  it('prints the format version first', () => {
    const document = printMigrationMetadataDocument(metadata);
    expect(Object.keys(document)[0]).toBe('formatVersion');
    expect(document).toEqual({ formatVersion: 1, ...metadata });
  });

  it('parses what it prints into the same metadata', () => {
    const printed = JSON.parse(JSON.stringify(printMigrationMetadataDocument(metadata)));
    expect(parseMigrationMetadataDocument(printed, '/m/migration.json').assertOk()).toEqual(
      metadata,
    );
  });

  it('refuses a file written by a newer release', () => {
    expect(
      caught(() =>
        parseMigrationMetadataDocument({ ...metadata, formatVersion: 2 }, '/m/migration.json'),
      ),
    ).toMatchObject({
      code: 'MIGRATION.FORMAT_VERSION_NEWER',
      where: { path: '/m/migration.json' },
    });
  });

  it('refuses a file with the old schemaVersion field', () => {
    expect(
      caught(() =>
        parseMigrationMetadataDocument({ schemaVersion: '1', ...metadata }, '/m/migration.json'),
      ),
    ).toMatchObject({ code: 'MIGRATION.FORMAT_VERSION_MISSING' });
  });

  it('refuses a field it does not know', () => {
    const result = parseMigrationMetadataDocument(
      { formatVersion: 1, ...metadata, labels: ['x'] },
      '/m/migration.json',
    );
    expect(result.ok).toBe(false);
    expect(result.ok ? undefined : result.failure).toContain('labels');
  });
});

describe('migration.json format version 0, which a release candidate wrote', () => {
  it('converts to the version 1 document the format script writes, and parses into the same metadata', () => {
    expect(migrationMetadataV1FromV0({ ...metadata })).toEqual({ formatVersion: 1, ...metadata });
    expect(parseMigrationMetadataDocument(metadata, '/m/migration.json').assertOk()).toEqual(
      metadata,
    );
  });

  it('is refused when it holds a field a migration.json does not have', () => {
    const result = parseMigrationMetadataDocument(
      { ...metadata, labels: ['x'] },
      '/m/migration.json',
    );
    expect(result.ok ? undefined : result.failure).toContain('labels');
  });

  it('is refused when a field it needs is missing', () => {
    const { createdAt: _, ...withoutCreatedAt } = metadata;
    expect(parseMigrationMetadataDocument(withoutCreatedAt, '/m/migration.json').ok).toBe(false);
  });
});
