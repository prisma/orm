import {
  type DateTimeStoredTextOptions,
  dateTimeStoredText,
} from '@internal/framework-components/codec';
import { describe, expect, it } from 'vitest';
import {
  pgDateStoredText,
  pgTimeStoredText,
  pgTimestampStoredText,
  pgTimestamptzStoredText,
} from '../src/core/data-types';
import { pgTimestampDateDescriptor, pgTimestamptzDateDescriptor } from '../src/core/date-codecs';
import { ordinaryDate } from '../src/core/date-time-wire-text';
import { isoYearText } from '../src/core/postgres-year-text';
import {
  pgDateStringDescriptor,
  pgTimeStringDescriptor,
  pgTimestampStringDescriptor,
  pgTimestamptzStringDescriptor,
} from '../src/core/temporal-string-codecs';

const TEXTS_OF_EACH_TYPE = 3000;
const CONTEXT = { name: 'test', usedAt: [] };

/** A number generator with a fixed seed, so that a failure can be repeated. */
function numbersBelow(): (limit: number) => number {
  let state = 1;
  return (limit) => {
    state = (state * 48_271) % 2_147_483_647;
    return state % limit;
  };
}

/** Texts of nearly every form, right and slightly wrong, for one type. */
function textsOf(shape: DateTimeStoredTextOptions['shape']): string[] {
  const below = numbersBelow();
  const pick = (choices: readonly string[]) => choices[below(choices.length)] ?? '';
  const field = (limit: number) => String(below(limit)).padStart(2, '0');
  const digits = (count: number) => Array.from({ length: count }, () => below(10)).join('');
  const date = () =>
    `${pick(['2024', '1900', '2000', '0999', '1000', '0044', '9999', '12026', '+012026', digits(4)])}-${field(14)}-${field(33)}`;
  const time = () =>
    `${field(25)}:${field(61)}:${field(61)}${pick(['', '.', '.000', '.120', `.${digits(1 + below(7))}`])}`;
  const offset = () =>
    pick(['+00', 'Z', '+00:00', '', '-03:30', `+${field(25)}`, `-${field(25)}:${field(61)}:30`]);
  const suffix = () => (below(20) === 0 ? pick([' BC', ' ', 'x', '\n']) : '');
  const text = {
    date,
    time,
    timeWithOffset: () => `${time()}${offset()}`,
    dateTime: () => `${date()}${pick([' ', 'T', 't'])}${time()}`,
    instant: () => `${date()}${pick([' ', 'T'])}${time()}${offset()}`,
  }[shape];
  return Array.from({ length: TEXTS_OF_EACH_TYPE }, () => `${text()}${suffix()}`);
}

const START_OF_AN_ISO_DATE = /^[+-]?\d{4,}-\d{2}-\d{2}/;

const TYPES = {
  timestamptz: {
    codec: pgTimestamptzDateDescriptor.factory({})(CONTEXT),
    options: {
      shape: 'instant',
      ownerId: 'pg/timestamptz',
      range: { earliest: '-004713-11-24T00:00:00Z', latest: '+275760-09-13T00:00:00Z' },
    },
    utc: '',
    refusal:
      'pg/timestamptz-date@1 requires a valid Date or a representable ISO PostgreSQL timestamp with time zone; use TimestamptzString for unsupported values',
  },
  timestamp: {
    codec: pgTimestampDateDescriptor.factory({})(CONTEXT),
    options: {
      shape: 'dateTime',
      ownerId: 'pg/timestamp',
      range: { earliest: '-004713-11-24T00:00:00', latest: '+275760-09-13T23:59:59.999999' },
    },
    utc: 'Z',
    refusal:
      'pg/timestamp-date@1 requires a valid Date or a representable ISO PostgreSQL timestamp, read as UTC; use TimestampString for unsupported values',
  },
} as const;

type Outcome = string | { readonly code: unknown; readonly message: string };

function outcome(read: () => string): Outcome {
  try {
    return read();
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return { code: 'code' in error ? error.code : error.name, message: error.message };
  }
}

function fullReading(options: DateTimeStoredTextOptions, text: string): Outcome {
  return outcome(() => dateTimeStoredText(isoYearText(text), options, text));
}

describe('a codec gives for any text what the full reading gives', () => {
  it.each([
    [pgDateStringDescriptor.factory()(CONTEXT), 'date'],
    [pgTimeStringDescriptor.factory({})(CONTEXT), 'time'],
    [pgTimestampStringDescriptor.factory({})(CONTEXT), 'dateTime'],
    [pgTimestamptzStringDescriptor.factory({})(CONTEXT), 'instant'],
  ] as const)('as text of the shape $1', (codec, shape) => {
    const endOfDay = '24:00:00';
    const texts = textsOf(shape).filter((text) => !text.startsWith(endOfDay));
    const full = texts.map((text) => fullReading({ shape, ownerId: codec.id }, text));
    expect(full.filter((read) => typeof read === 'string').length).toBeGreaterThan(300);
    expect(texts.map((text) => outcome(() => codec.fromWireSync(text, {})))).toEqual(full);
  });

  it.each(['timestamptz', 'timestamp'] as const)('as the Date of a %s', (type) => {
    const { codec, options, utc, refusal } = TYPES[type];
    const texts = textsOf(options.shape);
    const full = texts.map((text): Outcome => {
      if (!START_OF_AN_ISO_DATE.test(text)) {
        return { code: 'RUNTIME.DATE_STYLE_NOT_ISO', message: expect.any(String) };
      }
      const stored = fullReading(options, text);
      return typeof stored === 'string'
        ? new Date(`${stored}${utc}`).toISOString()
        : { code: 'RangeError', message: refusal };
    });
    expect(full.filter((read) => typeof read === 'string').length).toBeGreaterThan(300);
    expect(texts.map((text) => outcome(() => codec.fromWireSync(text, {}).toISOString()))).toEqual(
      full,
    );
  });
});

describe('ordinaryDate', () => {
  it.each([
    ['instant', '2024-02-28 12:34:56+00', '2024-02-28T12:34:56.000Z'],
    ['instant', '2024-12-31 23:59:59.123456+00', '2024-12-31T23:59:59.123Z'],
    ['instant', '2024-01-01T00:30:00.5+01:00', '2023-12-31T23:30:00.500Z'],
    ['instant', '2024-12-31 20:30:00-03:30', '2025-01-01T00:00:00.000Z'],
    ['dateTime', '2024-04-30 12:34:56.05', '2024-04-30T12:34:56.050Z'],
  ] as const)('reads the %s %s without the full reading', (shape, text, iso) => {
    expect(ordinaryDate(shape, text)?.toISOString()).toBe(iso);
  });

  it.each([
    ['instant', '2024-02-29 12:34:56+00'],
    ['instant', '2023-02-30 12:34:56+00'],
    ['instant', '2024-04-31 12:34:56+00'],
    ['instant', '2024-01-01 24:00:00+00'],
    ['instant', '2024-01-01 12:34:56'],
    ['instant', '2024-01-01 12:34:56+24'],
    ['instant', '2024-01-01 12:34:56+00:00:30'],
    ['instant', '2024-01-01 12:34:56+00 BC'],
    ['dateTime', '2024-01-01 12:34:56+00'],
    ['dateTime', '2024-01-01 12:34:56.1234567'],
    ['dateTime', 'infinity'],
    ['dateTime', null],
    ['dateTime', ['2024-01-01 12:34:56']],
  ] as const)('leaves the %s %o to the full reading', (shape, wire) => {
    expect(ordinaryDate(shape, wire)).toBeUndefined();
  });
});

it('every type of a shape holds the first and the last value that the quick reading takes', () => {
  expect([
    pgDateStoredText('0000-01-01'),
    pgDateStoredText('9999-12-31'),
    pgTimeStoredText('00:00:00'),
    pgTimeStoredText('23:59:59.999999'),
    pgTimestampStoredText('0000-01-01T00:00:00'),
    pgTimestampStoredText('9999-12-31T23:59:59.999999'),
    pgTimestamptzStoredText('0000-01-01T00:00:00+23:59'),
    pgTimestamptzStoredText('9999-12-31T23:59:59.999999-23:59'),
  ]).toEqual([
    '0000-01-01',
    '9999-12-31',
    '00:00:00',
    '23:59:59.999999',
    '0000-01-01T00:00:00',
    '9999-12-31T23:59:59.999999',
    '-000001-12-31T00:01:00Z',
    '+010000-01-01T23:58:59.999999Z',
  ]);
});
