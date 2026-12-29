import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { compareWithOpsSource, deleteOpsSource, writeOpsSource } from '../src/ops-source';

const HASH = 'a'.repeat(64);
const WRITTEN = "export default [addColumn('person', 'displayName')];\n";
const EDITED = "export default [addColumn('person', 'displayName'), rawSql('UPDATE person')];\n";

describe('ops.source.json beside a migration', () => {
  let dir: string;
  const put = (file: string, text: string) => writeFile(join(dir, file), text);

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'ops-source-'));
    await put('migration.ts', WRITTEN);
    await writeOpsSource(dir, { migrationHash: HASH, migrationTs: WRITTEN });
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('holds the text as one JSON string and ends with a line end', async () => {
    expect(await readFile(join(dir, 'ops.source.json'), 'utf-8')).toBe(
      `{\n  "formatVersion": 1,\n  "migrationHash": "${HASH}",\n  "migrationTs": ${JSON.stringify(WRITTEN)}\n}\n`,
    );
  });

  it('says ops.json is up to date when migration.ts did not change', async () => {
    expect(await compareWithOpsSource(dir, HASH)).toBe('unchanged');
  });

  it('says ops.json is out of date when an operation was added to migration.ts', async () => {
    await put('migration.ts', EDITED);
    expect(await compareWithOpsSource(dir, HASH)).toBe('changed');
  });

  it('says ops.json is up to date when migration.ts was only formatted', async () => {
    await put('migration.ts', 'export default [\r\n  addColumn("person", "displayName"),\r\n]');
    expect(await compareWithOpsSource(dir, HASH)).toBe('unchanged');
  });

  it('says ops.json is out of date when migration.ts no longer parses', async () => {
    await put('migration.ts', `${WRITTEN}<<<<<<< HEAD\n`);
    expect(await compareWithOpsSource(dir, HASH)).toBe('changed');
  });

  describe('when it cannot tell, says ops.json is up to date', () => {
    beforeEach(() => put('migration.ts', EDITED));

    it('without a migration.ts', async () => {
      await rm(join(dir, 'migration.ts'));
      expect(await compareWithOpsSource(dir, HASH)).toBe('unchanged');
    });

    it('without an ops.source.json', async () => {
      expect(await deleteOpsSource(dir)).toBe(true);
      expect(await deleteOpsSource(dir)).toBe(false);
      expect(await compareWithOpsSource(dir, HASH)).toBe('unchanged');
    });

    it('when ops.json was written again since', async () => {
      expect(await compareWithOpsSource(dir, 'b'.repeat(64))).toBe('unchanged');
    });

    it.each([
      [
        'has a higher format version',
        JSON.stringify({ formatVersion: 2, migrationHash: HASH, migrationTs: WRITTEN }),
      ],
      [
        'holds a text that does not parse',
        JSON.stringify({ formatVersion: 1, migrationHash: HASH, migrationTs: 'export default [' }),
      ],
    ])('when ops.source.json %s', async (_, text) => {
      await put('ops.source.json', text);
      expect(await compareWithOpsSource(dir, HASH)).toBe('unchanged');
    });
  });

  it.each([
    ['is not JSON', '<<<<<<< HEAD\n{}'],
    ['is no object', 'null'],
    ['has no format version', JSON.stringify({ migrationHash: HASH, migrationTs: WRITTEN })],
    ['has no text', JSON.stringify({ formatVersion: 1, migrationHash: HASH })],
  ])('says that ops.source.json is unreadable when it %s', async (_, text) => {
    await put('ops.source.json', text);
    expect(await compareWithOpsSource(dir, HASH)).toBe('unreadable');
    await rm(join(dir, 'migration.ts'));
    expect(await compareWithOpsSource(dir, HASH)).toBe('unchanged');
  });

  it('says that ops.source.json is unreadable when it is there and cannot be opened', async () => {
    await rm(join(dir, 'ops.source.json'));
    await mkdir(join(dir, 'ops.source.json'));
    expect(await compareWithOpsSource(dir, HASH)).toBe('unreadable');
  });

  it('still compares the texts when ops.source.json has a field it does not know', async () => {
    await put('migration.ts', EDITED);
    await put(
      'ops.source.json',
      JSON.stringify({ formatVersion: 1, migrationHash: HASH, migrationTs: WRITTEN, later: true }),
    );
    expect(await compareWithOpsSource(dir, HASH)).toBe('changed');
  });
});
