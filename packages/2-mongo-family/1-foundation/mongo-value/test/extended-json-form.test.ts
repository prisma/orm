import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Binary, BSONRegExp, Decimal128, EJSON } from 'bson';
import { describe, expect, it } from 'vitest';
import { hasUsualDecimal128Bytes } from '../src/decimal128-form';
import { checkExtendedJson } from '../src/extended-json-form';

const accepts = (json: unknown) => checkExtendedJson(json).ok;

/** Numbers that are the same in every run. */
function sequence(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
    return Math.floor((state / 2 ** 32) * below);
  };
}

function libraryKeeps(text: string): boolean {
  try {
    return Decimal128.fromString(text).toString() === text;
  } catch {
    return false;
  }
}

describe('the text of $numberDecimal', () => {
  const next = sequence(1);
  const digits = (length: number) => Array.from({ length }, () => next(10)).join('');
  const generated = Array.from({ length: 4_000 }, () => {
    const sign = next(4) === 0 ? '-' : '';
    const whole = digits(1 + next(next(4) === 0 ? 36 : 4));
    const fraction = next(2) === 0 ? '' : `.${digits(1 + next(next(4) === 0 ? 36 : 8))}`;
    const size = [10, 50, 6200][next(3)] ?? 10;
    const power = next(2) === 0 ? '' : `E${['+', '-', ''][next(3)]}${next(size)}`;
    return `${sign}${whole}${fraction}${power}`;
  });
  const canonical = generated.flatMap((text) => {
    try {
      return [Decimal128.fromString(text).toString()];
    } catch {
      return [];
    }
  });
  const edges = [
    ...['', '-', '.5', '5.', '+1', '01', '1e5', '1E5', '1E+0', '1E0', '0E0', '-0', '0.0', '00'],
    ...['NaN', '-NaN', 'nan', 'Infinity', '-Infinity', '+Infinity', 'inf', ' 1', '1 ', '1_0'],
    ...['0E+6111', '0E+6112', '0E-6176', '0E-6177', '1E+6111', '1E+6112', '1E-6176', '1E-6177'],
    ...['0.000001', '0.0000001', '1E-7', '0E-6', '0.000000', '0E-7', '1E+33', '1E+34', '1.0E+34'],
    ...['9'.repeat(34), '9'.repeat(35), `1${'0'.repeat(33)}`, `${'9'.repeat(34)}E+6111`],
    `9.${'9'.repeat(33)}E+6144`,
    `1.${'0'.repeat(33)}E+6144`,
    `1.${'0'.repeat(32)}E+6144`,
  ];

  it('is accepted exactly when the bson library reads and writes it unchanged', () => {
    const texts = [...edges, ...generated, ...canonical];
    expect(
      texts.filter((text) => accepts({ $numberDecimal: text }) !== libraryKeeps(text)),
    ).toEqual([]);
    expect(canonical.length).toBeGreaterThan(1_000);
  });

  it('goes with the bytes the library gives it, and no other bytes', () => {
    const bytes = Array.from({ length: 4_000 }, () => {
      const value = Uint8Array.from({ length: 16 }, () => (next(3) === 0 ? 0 : next(256)));
      if (next(2) === 0) value[14] = (value[14] ?? 0) & 0xfe;
      return value;
    });
    const special = [0x7c, 0xfc, 0x78, 0xf8, 0x7e, 0x60].flatMap((top) =>
      [0, 1].map((low) =>
        Uint8Array.from({ length: 16 }, (_, at) => (at === 15 ? top : at ? 0 : low)),
      ),
    );
    const keeps = (value: Uint8Array) => {
      const text = new Decimal128(value).toString();
      return libraryKeeps(text) && Buffer.from(Decimal128.fromString(text).bytes).equals(value);
    };
    const all = [...bytes, ...special].map((value) => ({ value, kept: keeps(value) }));
    expect(all.filter(({ value, kept }) => hasUsualDecimal128Bytes(value) !== kept)).toEqual([]);
    expect(all.filter(({ kept }) => kept).length).toBeGreaterThan(1_000);
    expect(all.filter(({ kept }) => !kept).length).toBeGreaterThan(500);
  });
});

describe('the base64 of $binary', () => {
  const next = sequence(2);
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const generated = Array.from({ length: 5_000 }, () => {
    const text = Array.from({ length: next(10) }, () => alphabet[next(64)]).join('');
    return `${text}${'='.repeat(next(3))}`;
  });

  it('is accepted exactly when the bson library reads and writes it unchanged', () => {
    const libraryWrites = (base64: string) =>
      Buffer.from(Binary.createFromBase64(base64, 0).buffer).toString('base64');
    const texts = [...generated, '', '=', '====', 'AQI', 'AQI=', 'AQJ=', 'AQ==', 'AR==', 'AQI=\n'];
    const wrong = texts.filter(
      (base64) =>
        accepts({ $binary: { base64, subType: '00' } }) !== (libraryWrites(base64) === base64),
    );
    expect(wrong).toEqual([]);
  });
});

describe('the options of $regularExpression', () => {
  it('are accepted exactly when the bson library takes them and writes them in the same order', () => {
    const letters = ['', 'g', 'i', 'l', 'm', 's', 'u', 'x'];
    const all = letters.flatMap((a) => letters.flatMap((b) => letters.map((c) => `${a}${b}${c}`)));
    const libraryKeeps = (options: string) => {
      try {
        return new BSONRegExp('a', options).options === options;
      } catch {
        return false;
      }
    };
    const wrong = all.filter(
      (options) =>
        accepts({ $regularExpression: { pattern: 'a', options } }) !== libraryKeeps(options),
    );
    expect(wrong).toEqual([]);
  });
});

describe('a vector', () => {
  it('is accepted exactly when the bson library stores it', () => {
    const next = sequence(3);
    const vectors = Array.from({ length: 3_000 }, () =>
      Uint8Array.from({ length: next(12) }, (_, at) =>
        at === 0 ? ([0x03, 0x27, 0x10, 0x55][next(4)] ?? 0) : at === 1 ? next(10) : next(256),
      ),
    );
    const libraryStores = (bytes: Uint8Array) => {
      try {
        EJSON.serialize(new Binary(bytes, 9), { relaxed: false });
        return true;
      } catch {
        return false;
      }
    };
    const wrong = vectors.filter((bytes) => {
      const base64 = Buffer.from(bytes).toString('base64');
      return accepts({ $binary: { base64, subType: '09' } }) !== libraryStores(bytes);
    });
    expect(wrong).toEqual([]);
  });
});

describe('the packages an entry point loads', () => {
  const src = join(import.meta.dirname, '../src');

  /** The packages `file` imports, itself or through its relative imports, apart from types. */
  function packagesOf(file: string, seen = new Set<string>()): readonly string[] {
    if (seen.has(file)) return [];
    seen.add(file);
    const source = readFileSync(file, 'utf8');
    const imports = source.matchAll(/^(?:import|export)\s(?!type\b)[^;]*?from '([^']+)'/gm);
    return [...imports].flatMap(([, specifier = '']) =>
      specifier.startsWith('.')
        ? packagesOf(join(dirname(file), `${specifier}.ts`), seen)
        : [specifier],
    );
  }

  it.each(['index', 'extended-json'])('%s loads no BSON library', (entry) => {
    const loaded = packagesOf(join(src, `exports/${entry}.ts`));
    expect(loaded.filter((name) => !name.startsWith('@internal/utils/'))).toEqual([]);
  });

  it('extended-json loads our own utilities, so the imports are followed', () => {
    expect(packagesOf(join(src, 'exports/extended-json.ts'))).toContain('@internal/utils/result');
  });
});
