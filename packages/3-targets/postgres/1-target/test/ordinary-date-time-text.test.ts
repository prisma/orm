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

function outcome(read: () => string): string {
  try {
    return read();
  } catch (error) {
    return String(error);
  }
}

function fullReading(options: DateTimeStoredTextOptions, text: string): string {
  return outcome(() => dateTimeStoredText(isoYearText(text), options, text));
}

describe('the quick reading of ordinary text gives what the full reading gives', () => {
  const timestamptz = {
    shape: 'instant',
    ownerId: 'pg/timestamptz',
    range: { earliest: '-004713-11-24T00:00:00Z', latest: '+275760-09-13T00:00:00Z' },
  } as const;
  const timestamp = {
    shape: 'dateTime',
    ownerId: 'pg/timestamp',
    range: { earliest: '-004713-11-24T00:00:00', latest: '+275760-09-13T23:59:59.999999' },
  } as const;

  it.each<[DateTimeStoredTextOptions, (text: string) => string]>([
    [
      {
        shape: 'date',
        ownerId: 'pg/date',
        range: { earliest: '-004713-11-24', latest: '+275760-09-13' },
      },
      pgDateStoredText,
    ],
    [{ shape: 'time', ownerId: 'pg/time' }, pgTimeStoredText],
    [timestamp, pgTimestampStoredText],
    [timestamptz, pgTimestamptzStoredText],
  ])('for the data type of $0.shape text', (options, storedText) => {
    const texts = textsOf(options.shape);
    const full = texts.map((text) => fullReading(options, text));
    expect(full.filter((text) => !text.includes('Error')).length).toBeGreaterThan(300);
    expect(texts.map((text) => outcome(() => storedText(text)))).toEqual(full);
  });

  it.each([
    [pgDateStringDescriptor.factory()(CONTEXT), 'date'],
    [pgTimeStringDescriptor.factory({})(CONTEXT), 'time'],
    [pgTimestampStringDescriptor.factory({})(CONTEXT), 'dateTime'],
    [pgTimestamptzStringDescriptor.factory({})(CONTEXT), 'instant'],
  ] as const)('for the text codec of $1 text', (codec, shape) => {
    const texts = textsOf(shape).filter((text) => !/^\d{2}:.*24:00:00|^24:00:00/.test(text));
    const full = texts.map((text) => fullReading({ shape, ownerId: codec.id }, text));
    expect(texts.map((text) => outcome(() => codec.fromWireSync(text, {})))).toEqual(full);
  });

  it.each([
    [pgTimestamptzDateDescriptor.factory({})(CONTEXT), timestamptz, ''],
    [pgTimestampDateDescriptor.factory({})(CONTEXT), timestamp, 'Z'],
  ] as const)('for the Date codec of $1.shape text', (codec, options, utc) => {
    const texts = textsOf(options.shape);
    const full = texts.map((text) => {
      const stored = fullReading(options, text);
      return stored.includes('Error') ? 'refused' : new Date(`${stored}${utc}`).toISOString();
    });
    const read = texts.map((text) => {
      const date = outcome(() => codec.fromWireSync(text, {}).toISOString());
      return date.includes('Error') ? 'refused' : date;
    });
    expect(read).toEqual(full);
  });
});
