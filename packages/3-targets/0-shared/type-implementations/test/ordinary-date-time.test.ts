import { describe, expect, it } from 'vitest';
import {
  type OrdinaryShape,
  ordinaryDateTimeText,
  ordinaryInstant,
} from '../src/ordinary-date-time';

describe('ordinaryInstant', () => {
  it.each([
    ['2024-02-29 12:34:56+00', '2024-02-29T12:34:56.000Z'],
    ['2024-02-29 12:34:56.5+00', '2024-02-29T12:34:56.500Z'],
    ['2024-02-29 12:34:56.05+00', '2024-02-29T12:34:56.050Z'],
    ['2024-02-29 12:34:56.123999+00', '2024-02-29T12:34:56.123Z'],
    ['2024-02-29T12:34:56.123Z', '2024-02-29T12:34:56.123Z'],
    ['2024-02-29T12:34:56.123+00:00', '2024-02-29T12:34:56.123Z'],
    ['2024-01-01 00:30:00+01', '2023-12-31T23:30:00.000Z'],
    ['2024-12-31 20:30:00-03:30', '2025-01-01T00:00:00.000Z'],
    ['1000-01-01 00:00:00+23:59', '0999-12-31T00:01:00.000Z'],
    ['9999-12-31 23:59:59.999999-23:59', '+010000-01-01T23:58:59.999Z'],
  ])('reads %s', (text, iso) => {
    const milliseconds = ordinaryInstant(text, 'with offset');
    expect(new Date(milliseconds ?? Number.NaN).toISOString()).toBe(iso);
  });

  it('reads a date and time without an offset as UTC', () => {
    expect(ordinaryInstant('2024-02-29 12:34:56.5', 'without offset')).toBe(
      Date.parse('2024-02-29T12:34:56.5Z'),
    );
  });

  it.each([
    '2024-02-29 12:34:56',
    '2024-02-29 12:34:56+0',
    '2024-02-29 12:34:56+24',
    '2024-02-29 12:34:56+02:60',
    '2024-02-29 12:34:56+02:0',
    '2024-02-29 12:34:56+02.30',
    '2024-02-29 12:34:56+02:00:30',
    '2024-02-29 12:34:56*02',
    '2024-02-29 12:34:56z',
    '2024-02-29 12:34:56+00 BC',
    '2023-02-29 12:34:56+00',
  ])('leaves %s to the full reading', (text) => {
    expect(ordinaryInstant(text, 'with offset')).toBeUndefined();
  });

  it.each(['2024-02-29 12:34:56+00', '2024-02-29 12:34:56Z', '2024-02-29', 'infinity'])(
    'leaves %s to the full reading when no offset is expected',
    (text) => {
      expect(ordinaryInstant(text, 'without offset')).toBeUndefined();
    },
  );
});

describe('ordinaryDateTimeText', () => {
  it.each<[OrdinaryShape, string, string]>([
    ['date', '2024-02-29', '2024-02-29'],
    ['date', '1000-12-31', '1000-12-31'],
    ['date', '2000-02-29', '2000-02-29'],
    ['date', '2023-04-30', '2023-04-30'],
    ['time', '00:00:00', '00:00:00'],
    ['time', '23:59:59.999999', '23:59:59.999999'],
    ['time', '12:34:56.120', '12:34:56.12'],
    ['time', '12:34:56.000', '12:34:56'],
    ['dateTime', '2024-02-29 12:34:56.5', '2024-02-29T12:34:56.5'],
    ['dateTime', '2024-02-29T12:34:50', '2024-02-29T12:34:50'],
    ['instant', '2024-02-29 12:34:56.5+00', '2024-02-29T12:34:56.5Z'],
    ['instant', '2024-02-29T12:34:56.500Z', '2024-02-29T12:34:56.5Z'],
    ['instant', '2024-02-29T12:34:56+00:00', '2024-02-29T12:34:56Z'],
  ])('gives the stored form of the %s %s', (shape, text, stored) => {
    expect(ordinaryDateTimeText(text, shape)).toBe(stored);
  });

  it.each<[OrdinaryShape, string]>([
    ['date', '0999-12-31'],
    ['date', '10000-01-01'],
    ['date', '2024-02-30'],
    ['date', '1900-02-29'],
    ['date', '2023-04-31'],
    ['date', '2024-01-32'],
    ['date', '2024-13-01'],
    ['date', '2024-00-01'],
    ['date', '2024-01-00'],
    ['date', '2024/01-01'],
    ['date', '2024-01/01'],
    ['date', '2024-01-0a'],
    ['date', '2024-01-0:'],
    ['date', '2o24-01-01'],
    ['date', '202o-01-01'],
    ['date', '2024-01-01 '],
    ['date', '0044-03-15 BC'],
    ['date', '2024-01-01 12:34:56'],
    ['date', '2024-01-0１'],
    ['time', '24:00:00'],
    ['time', '12:60:00'],
    ['time', '12:00:60'],
    ['time', '12-00:00'],
    ['time', '12:00-00'],
    ['time', '12:34'],
    ['time', '12:34:56.'],
    ['time', '12:34:56,5'],
    ['time', '12:34:56.1234567'],
    ['time', '12:34:56+00'],
    ['timeWithOffset', '12:34:56+02'],
    ['dateTime', '2024-02-29'],
    ['dateTime', '2024-02-29t12:34:56'],
    ['dateTime', '2024-02-29 12:34:56+00'],
    ['dateTime', '2024-02-30 12:34:56'],
    ['instant', '2024-02-29 12:34:56'],
    ['instant', '2024-02-29 12:34:56+02'],
    ['instant', '2024-02-29 12:34:56+02:00:00Z'],
    ['instant', '2024-02-29 25:34:56+00'],
    ['instant', 'infinity'],
    ['instant', ''],
  ])('leaves the %s %s to the full reading', (shape, text) => {
    expect(ordinaryDateTimeText(text, shape)).toBeUndefined();
  });

  it.each([null, undefined, 20240101, new Date(0), ['2024-01-01']])(
    'leaves %o, which is no text, to the full reading',
    (value) => {
      expect({
        text: ordinaryDateTimeText(value, 'date'),
        instant: ordinaryInstant(value, 'without offset'),
      }).toEqual({ text: undefined, instant: undefined });
    },
  );
});
