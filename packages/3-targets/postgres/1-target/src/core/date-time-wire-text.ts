import { type DateTimeShape, dateTimeStoredText } from '@internal/framework-components/codec';
import { ifDefined } from '@internal/utils/defined';
import { errorDateStyleNotIso } from './errors';
import { isoYearText } from './postgres-year-text';

export interface DateTimeWireReading {
  readonly shape: DateTimeShape;
  readonly holdsInfinity: boolean;
  readonly maxOffsetHours?: number;
}

const INFINITIES: ReadonlySet<string> = new Set(['infinity', '-infinity']);
const ISO_DATE_PREFIX = /^[+-]?\d{4,}-\d{2}-\d{2}/;
const LONG_YEAR_DATE = /^(\d{7,})(-\d{2}-\d{2})$/;
const END_OF_DAY = '24:00:00';
const MIDNIGHT = '00:00:00';

const DATE =
  '\\d{4}-(?:(?:0[1-9]|1[0-2])-(?:0[1-9]|1\\d|2[0-8])|(?:0[13-9]|1[0-2])-(?:29|30)|(?:0[13578]|1[02])-31)';
const TIME = '(?:[01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d(?:\\.\\d{0,5}[1-9])?';
const OFFSET = '[+-](?:[01]\\d|2[0-3])(?::[0-5]\\d)?';

/**
 * The text PostgreSQL prints under DateStyle ISO for nearly every value: a four-digit year, a date that exists and is not 29 February, a time that exists, and a fraction of at most six digits without zeros at its end. A value that matches is read without the full reading, and so without a check of its type's range: a pattern may only match what every type of its shape holds. Text that doesn't match, right or wrong, gets the full reading.
 */
const ORDINARY = {
  date: new RegExp(`^${DATE}$`),
  time: new RegExp(`^${TIME}$`),
  dateTime: new RegExp(`^${DATE}[ T]${TIME}$`),
  instant: new RegExp(`^${DATE}[ T]${TIME}${OFFSET}$`),
  utcInstant: new RegExp(`^${DATE}[ T]${TIME}\\+00(?::00)?$`),
};

function withT(wire: string, end?: number): string {
  return `${wire.slice(0, 10)}T${wire.slice(11, end)}`;
}

/** The stored form of ordinary text, or `undefined` for text that needs the full reading, which an instant outside UTC does. */
function ordinaryStoredText(shape: DateTimeShape, wire: unknown): string | undefined {
  if (typeof wire !== 'string') return undefined;
  switch (shape) {
    case 'date':
    case 'time':
      return ORDINARY[shape].test(wire) ? wire : undefined;
    case 'dateTime':
      return ORDINARY.dateTime.test(wire) ? withT(wire) : undefined;
    case 'instant':
      return ORDINARY.utcInstant.test(wire) ? `${withT(wire, wire.lastIndexOf('+'))}Z` : undefined;
    case 'timeWithOffset':
      return undefined;
  }
}

/** The `Date` that an ordinary `timestamptz` names, or an ordinary `timestamp` read as UTC, or `undefined` for text that needs the full reading. */
export function ordinaryDate(shape: 'instant' | 'dateTime', wire: unknown): Date | undefined {
  if (typeof wire !== 'string' || !ORDINARY[shape].test(wire)) return undefined;
  if (shape === 'dateTime') return new Date(`${withT(wire)}Z`);
  const offsetHasMinutes = wire.at(-3) === ':';
  return new Date(offsetHasMinutes ? withT(wire) : `${withT(wire)}:00`);
}

/** `wire`, a date or timestamp PostgreSQL printed or its ISO 8601 stored form, unless it printed it under a DateStyle other than ISO, which is refused. `infinity` and `-infinity` print the same in every style. */
export function requireIsoDateStyle(codecId: string, wire: string): string {
  if (INFINITIES.has(wire) || ISO_DATE_PREFIX.test(wire)) return wire;
  throw errorDateStyleNotIso(codecId, wire);
}

/**
 * The stored form (ADR 254, "Date and time types") of the text PostgreSQL prints for a date or time type under DateStyle ISO, with the UTC offset of an instant converted to UTC. A value PostgreSQL holds beyond the stored form's range is read as ISO text of the same shape: a year of seven digits keeps them all, as in `+5874897-12-31`, and the end of the day stays `24:00:00`. Text PostgreSQL prints under another DateStyle is refused.
 */
export function storedTextFromWire(
  codecId: string,
  reading: DateTimeWireReading,
  wire: string,
): string {
  const ordinary = ordinaryStoredText(reading.shape, wire);
  if (ordinary !== undefined) return ordinary;
  if (reading.holdsInfinity && INFINITIES.has(wire)) return wire;
  const hasDate = reading.shape !== 'time' && reading.shape !== 'timeWithOffset';
  if (hasDate) requireIsoDateStyle(codecId, wire);

  const longYear = reading.shape === 'date' ? LONG_YEAR_DATE.exec(wire) : null;
  if (longYear !== null) return `+${longYear[1]}${longYear[2]}`;

  if (!hasDate && wire.startsWith(END_OF_DAY)) {
    const read = storedText(codecId, reading, `${MIDNIGHT}${wire.slice(END_OF_DAY.length)}`);
    return `${END_OF_DAY}${read.slice(MIDNIGHT.length)}`;
  }
  return storedText(codecId, reading, wire);
}

function storedText(codecId: string, reading: DateTimeWireReading, wire: string): string {
  return dateTimeStoredText(
    isoYearText(wire),
    {
      shape: reading.shape,
      ownerId: codecId,
      ...ifDefined('maxOffsetHours', reading.maxOffsetHours),
    },
    wire,
  );
}
