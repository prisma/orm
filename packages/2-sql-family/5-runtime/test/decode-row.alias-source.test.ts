import { describe, expect, it } from 'vitest';
import { type DecodeContext, sqlNativeArrayListDecoder } from '../src/codecs/decoding';
import { decodeRow } from './utils';

function missing(aliasSource: string) {
  const decodeCtx: DecodeContext = {
    aliases: ['id', 'email'],
    codecs: new Map(),
    columnRefs: new Map(),
    includeAliases: new Set(),
    manyAliases: new Set(),
    aliasSource,
  };
  return decodeRow({ id: 4 }, decodeCtx, {}, sqlNativeArrayListDecoder);
}

describe('a row that lacks a column, by where the expected columns came from', () => {
  it('refuses a row missing a column a projection names', async () => {
    await expect(missing('projection')).rejects.toMatchObject({
      code: 'RUNTIME.DECODE_FAILED',
      message: 'Row missing projection alias "email"',
      details: { alias: 'email', expectedAliases: ['id', 'email'], presentKeys: ['id'] },
    });
  });

  it('refuses a row missing a column a row spec declares', async () => {
    await expect(missing('row-spec')).rejects.toMatchObject({
      code: 'RUNTIME.RAW_ROW_COLUMN_MISSING',
      details: { column: 'email', declaredColumns: ['id', 'email'], resultColumns: ['id'] },
    });
  });

  it('refuses a row missing a column from a source it does not know', async () => {
    await expect(missing('view')).rejects.toMatchObject({
      code: 'RUNTIME.DECODE_FAILED',
      message: 'Row missing column "email"',
      details: {
        alias: 'email',
        aliasSource: 'view',
        expectedAliases: ['id', 'email'],
        presentKeys: ['id'],
      },
    });
  });
});
