import { describe, expect, it } from 'vitest';
import {
  parseOpsSourceDocument,
  printOpsSourceDocument,
} from '../../src/formats/ops-source/versions';

const source = { migrationHash: 'a'.repeat(64), migrationTs: 'export default class M {}\n' };

describe('ops.source.json format version 1', () => {
  it('prints the format version, the migration hash and the text of migration.ts', () => {
    expect(JSON.stringify(printOpsSourceDocument(source))).toBe(
      `{"formatVersion":1,"migrationHash":"${source.migrationHash}","migrationTs":"export default class M {}\\n"}`,
    );
  });

  it('reads a file as this release writes it', () => {
    expect(parseOpsSourceDocument({ formatVersion: 1, ...source })).toEqual(source);
  });

  it('ignores a field it does not know', () => {
    expect(parseOpsSourceDocument({ formatVersion: 1, ...source, note: 'x' })).toEqual(source);
  });

  it.each([
    ['no format version', source],
    ['no text', { formatVersion: 1, migrationHash: source.migrationHash }],
    ['no migration hash', { formatVersion: 1, migrationTs: source.migrationTs }],
    ['no object', null],
    ['a format version that is no version', { formatVersion: 0, ...source }],
  ])('calls a file with %s damaged', (_, document) => {
    expect(parseOpsSourceDocument(document)).toBe('damaged');
  });

  it('does not read a file in a newer format version, whatever it holds', () => {
    expect(parseOpsSourceDocument({ formatVersion: 2 })).toBe('newer');
  });
});
