import { describe, expect, it } from 'vitest';
import { mongoDuration, mongoDurationText, mongoTime, mongoTimeText } from '../src/core/data-types';
import { MONGO_DURATION_TEXT_FORM, MONGO_TIME_TEXT_FORM } from '../src/core/text-forms';

function combinations(...parts: readonly (readonly string[])[]): readonly string[] {
  return parts.reduce<readonly string[]>(
    (texts, part) => texts.flatMap((text) => part.map((each) => `${text}${each}`)),
    [''],
  );
}

const ENDS = ['', '\n', '\n\n', '\r', ' ', 'Z', '\u2028'];
const TIMES = [
  ...combinations(
    ['', ' ', 'T'],
    ['00', '09', '19', '20', '23', '24', '9', '-1', '٠٩'],
    [':00', ':30', ':59', ':60', ':7', '30'],
    ['', ':00', ':59', ':60', ':5'],
    ['', '.5', '.000', '.999', '.1230', '.1234', ',000', '.٠٠٠'],
    ENDS,
  ),
  '',
  'half past nine',
];
const DATE_PARTS = [
  '',
  '1Y',
  '-2M',
  '+3W',
  '007D',
  '1Y2M3W4D',
  '4D1Y',
  '-1Y2D',
  '1.5D',
  '٣D',
  '1y',
];
const TIME_PARTS = [
  '',
  'T',
  'T1H',
  'T-2H',
  'T30M',
  'T1.5S',
  'T-0.000001S',
  'T1.S',
  'T.5S',
  'T1,5S',
  'T1.5H',
  'T1H30M5S',
  'T5S1H',
  '1H',
];
const DURATIONS = [
  ...combinations(['', '-', '+', '--', ' '], ['P', 'p', ''], DATE_PARTS, TIME_PARTS, ENDS),
  '90 minutes',
];

/** The texts that a type stores exactly as they are given. */
function storedAsGiven(texts: readonly string[], stored: (text: string) => string) {
  return texts.filter((text) => {
    try {
      return stored(text) === text;
    } catch {
      return false;
    }
  });
}

describe('the form of a stored text', () => {
  it('has the pattern that is in the storage hash of released contracts', () => {
    expect([mongoTime.mongo.textForm, mongoDuration.mongo.textForm]).toEqual([
      {
        pattern: '^([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]\\.[0-9]{3}$(?!\\n)',
        example: '09:30:00.000',
      },
      {
        pattern:
          '^([+-]P(?!$)([0-9]+Y)?([0-9]+M)?([0-9]+W)?([0-9]+D)?(T(?!$)([0-9]+H)?([0-9]+M)?([0-9]+(\\.[0-9]+)?S)?)?|P(?!$)(-?[0-9]+Y)?(-?[0-9]+M)?(-?[0-9]+W)?(-?[0-9]+D)?(T(?!$)(-?[0-9]+H)?(-?[0-9]+M)?(-?[0-9]+(\\.[0-9]+)?S)?)?)$(?!\\n)',
        example: 'PT1H30M',
      },
    ]);
  });

  it.each([
    ['mongo/time', TIMES, mongoTimeText, MONGO_TIME_TEXT_FORM],
    ['mongo/duration', DURATIONS, mongoDurationText, MONGO_DURATION_TEXT_FORM],
  ])('matches exactly the texts that %s stores unchanged', (_id, texts, stored, { pattern }) => {
    const expected = storedAsGiven(texts, stored);
    expect(expected.length).toBeGreaterThan(20);
    expect(texts.filter((text) => new RegExp(pattern, 'u').test(text))).toEqual(expected);
  });
});
