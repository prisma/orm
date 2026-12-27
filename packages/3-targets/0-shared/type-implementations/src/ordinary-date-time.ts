/**
 * Quick readers for the text a database prints for nearly every date and time: a year from 1000 to 9999, two digits for each other field, and at most six fraction digits. They answer `undefined` for everything else, also for text that is wrong, and the caller then reads it in full, which knows every other form and words the refusals.
 */

export type OrdinaryShape = 'date' | 'time' | 'timeWithOffset' | 'dateTime' | 'instant';

const ZERO = 48;
const NINE = 57;
const PLUS = 43;
const MINUS = 45;
const DOT = 46;
const COLON = 58;
const SPACE = 32;
const UPPER_T = 84;
const UPPER_Z = 90;

const DATE_LENGTH = 10;
const SECONDS_LENGTH = 8;
const TIME_START = DATE_LENGTH + 1;
const FRACTION_START = TIME_START + SECONDS_LENGTH + 1;
const MAX_FRACTION_DIGITS = 6;
const MILLISECONDS_PER_MINUTE = 60_000;
const UTC_OFFSETS: readonly string[] = ['+00', 'Z', '+00:00'];

/** Larger than any field, so it fails the check of every field's largest value. */
const NO_NUMBER = 100;

function isDigit(text: string, at: number): boolean {
  const code = text.charCodeAt(at);
  return code >= ZERO && code <= NINE;
}

/** The number that the two digits at `at` write, or `NO_NUMBER` when they are not digits. */
function twoDigits(text: string, at: number): number {
  return isDigit(text, at) && isDigit(text, at + 1)
    ? (text.charCodeAt(at) - ZERO) * 10 + text.charCodeAt(at + 1) - ZERO
    : NO_NUMBER;
}

function yearOf(text: string): number {
  return twoDigits(text, 0) * 100 + twoDigits(text, 2);
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

function startsWithDate(text: string): boolean {
  const year = yearOf(text);
  const month = twoDigits(text, 5);
  const day = twoDigits(text, 8);
  return (
    twoDigits(text, 2) !== NO_NUMBER &&
    year >= 1000 &&
    year <= 9999 &&
    month >= 1 &&
    month <= 12 &&
    day >= 1 &&
    day <= daysInMonth(year, month) &&
    text.charCodeAt(4) === MINUS &&
    text.charCodeAt(7) === MINUS
  );
}

/** Where the time of day that starts at `at` ends, or -1 when none starts there. */
function endOfTime(text: string, at: number): number {
  const isTime =
    twoDigits(text, at) <= 23 &&
    twoDigits(text, at + 3) <= 59 &&
    twoDigits(text, at + 6) <= 59 &&
    text.charCodeAt(at + 2) === COLON &&
    text.charCodeAt(at + 5) === COLON;
  if (!isTime) return -1;
  const dot = at + SECONDS_LENGTH;
  if (text.charCodeAt(dot) !== DOT) return dot;
  let end = dot + 1;
  while (isDigit(text, end)) end++;
  const digits = end - dot - 1;
  return digits >= 1 && digits <= MAX_FRACTION_DIGITS ? end : -1;
}

/** Where the date and time that `text` starts with ends, or -1 when it starts with none. */
function endOfDateTime(text: string): number {
  const separator = text.charCodeAt(DATE_LENGTH);
  return (separator === SPACE || separator === UPPER_T) && startsWithDate(text)
    ? endOfTime(text, TIME_START)
    : -1;
}

/** The minutes of the UTC offset that `text` ends with from `at` on: `Z`, `+02` or `+05:30`. */
function offsetMinutes(text: string, at: number): number | undefined {
  const sign = text.charCodeAt(at);
  const length = text.length - at;
  if (sign === UPPER_Z && length === 1) return 0;
  if (sign !== PLUS && sign !== MINUS) return undefined;
  const hasMinutes = length === 6 && text.charCodeAt(at + 3) === COLON;
  if (length !== 3 && !hasMinutes) return undefined;
  const hours = twoDigits(text, at + 1);
  const minutes = hasMinutes ? twoDigits(text, at + 4) : 0;
  if (hours > 23 || minutes > 59) return undefined;
  return (sign === MINUS ? -1 : 1) * (hours * 60 + minutes);
}

/** The milliseconds since 1970 of the date and time that ends at `end`, read as UTC. */
function utcMilliseconds(text: string, end: number): number {
  let milliseconds = 0;
  for (let at = FRACTION_START; at < FRACTION_START + 3; at++) {
    milliseconds = milliseconds * 10 + (at < end ? text.charCodeAt(at) - ZERO : 0);
  }
  return Date.UTC(
    yearOf(text),
    twoDigits(text, 5) - 1,
    twoDigits(text, 8),
    twoDigits(text, TIME_START),
    twoDigits(text, TIME_START + 3),
    twoDigits(text, TIME_START + 6),
    milliseconds,
  );
}

/** `end`, where a time of day that starts at `timeStart` ends, moved before the zeros at the end of its fraction. */
function withoutTrailingZeros(text: string, timeStart: number, end: number): number {
  let last = end;
  if (end > timeStart + SECONDS_LENGTH) {
    while (text.charCodeAt(last - 1) === ZERO) last--;
    if (text.charCodeAt(last - 1) === DOT) last--;
  }
  return last;
}

/**
 * The milliseconds since 1970 of an ordinary date and time, with digits below a millisecond cut, as `Date` cuts them. Text without an offset is read as UTC.
 */
export function ordinaryInstant(
  text: unknown,
  offset: 'with offset' | 'without offset',
): number | undefined {
  if (typeof text !== 'string') return undefined;
  const end = endOfDateTime(text);
  if (end === -1) return undefined;
  if (offset === 'without offset') {
    return end === text.length ? utcMilliseconds(text, end) : undefined;
  }
  const minutes = offsetMinutes(text, end);
  return minutes === undefined
    ? undefined
    : utcMilliseconds(text, end) - minutes * MILLISECONDS_PER_MINUTE;
}

/** The stored form (ADR 254) of an ordinary date or time of the given shape, worked out without `Date`, which a runtime may lack. An instant is ordinary only in UTC, and a time with an offset never. */
export function ordinaryDateTimeText(text: unknown, shape: OrdinaryShape): string | undefined {
  if (typeof text !== 'string' || shape === 'timeWithOffset') return undefined;
  if (shape === 'date') {
    return text.length === DATE_LENGTH && startsWithDate(text) ? text : undefined;
  }
  if (shape === 'time') {
    return endOfTime(text, 0) === text.length
      ? text.slice(0, withoutTrailingZeros(text, 0, text.length))
      : undefined;
  }
  if (shape === 'instant' && !UTC_OFFSETS.some((offset) => text.endsWith(offset))) return undefined;
  const end = endOfDateTime(text);
  if (end === -1) return undefined;
  const time = text.slice(TIME_START, withoutTrailingZeros(text, TIME_START, end));
  const dateTime = `${text.slice(0, DATE_LENGTH)}T${time}`;
  if (shape === 'dateTime') return end === text.length ? dateTime : undefined;
  return UTC_OFFSETS.includes(text.slice(end)) ? `${dateTime}Z` : undefined;
}
