import { describe, expect, it } from 'vitest';
import { rawSqlTexts, templatePartText } from '../../src/template-text';

const texts = (strings: TemplateStringsArray, ..._values: unknown[]) => rawSqlTexts(strings);
const cooked = (strings: TemplateStringsArray) => [...strings];
const handBuilt = (strings: readonly (string | undefined)[], raw?: readonly string[]) =>
  Object.assign([...strings], raw === undefined ? {} : { raw }) as unknown as TemplateStringsArray;

describe('rawSqlTexts', () => {
  it.each([
    ['line breaks and tabs', texts`'\n\r\t\v\f\0\s'`, cooked`'\n\r\t\v\f\0\\s'`],
    ['quotes', texts`\'it\'\'s\' \"a\" \s`, cooked`\'it\'\'s\' \"a\" \\s`],
    ['code points', texts`\u004a\u{1F600}\u{0010FFFF}\s`, cooked`\u004a\u{1F600}\u{0010FFFF}\\s`],
    ['a doubled backslash', texts`'\\s' '\\\\' '\\b\\x61' \s`, cooked`'\\s' '\\\\' '\\b\\x61' \\s`],
    ['a backtick and a dollar', texts`\`a\` \$1 \s`, cooked`\`a\` \$1 \\s`],
    ['both ways to write ${', texts`\${a} $\{b} \$\{c} \s`, cooked`\${a} $\{b} \$\{c} \\s`],
    [
      'a backslash at the end of a line',
      texts`a \
b \s`,
      cooked`a \
b \\s`,
    ],
  ])(
    'sends %s as JavaScript reads it, beside a backslash JavaScript drops',
    (_name, sent, javascript) => {
      expect(sent).toEqual(javascript);
    },
  );

  it.each([
    ['a regular expression', texts`'^\s+\d\.\w\{2\}$'`, "'^\\s+\\d\\.\\w\\{2\\}$'"],
    ['a back reference', texts`'\1\2'`, "'\\1\\2'"],
    ['a digit after \\0', texts`U&'\0041'`, "U&'\\0041'"],
    ['an incomplete \\x', texts`'\x' '\x4'`, "'\\x' '\\x4'"],
    ['an incomplete \\u', texts`\unicode \u{zz}`, '\\unicode \\u{zz}'],
    ['a code point that does not exist', texts`\u{110000}`, '\\u{110000}'],
  ])('sends %s as written', (_name, sent, written) => {
    expect(sent).toEqual([written]);
  });

  it.each([
    ['ESCAPE', texts`LIKE 'a\_b' ESCAPE '\' AND b = 1`, ["LIKE 'a\\_b' ESCAPE '\\' AND b = 1"]],
    ['the whole template', texts`'\'`, ["'\\'"]],
    ['two of them', texts`'\' || '\'`, ["'\\' || '\\'"]],
    ['between interpolations', texts`${1} || '\' || ${2}`, ['', " || '\\' || ", '']],
  ])('keeps a backslash alone between two quotes: %s', (_name, sent, written) => {
    expect(sent).toEqual(written);
  });

  it.each([
    ['a quote before', texts`''\'`, ["'''"]],
    ['a quote after', texts`'\''`, ["'''"]],
    ['an escaped quote before', texts`\''\'`, ["'''"]],
    ['an escaped quote after', texts`'\'\''`, ["''''"]],
    ['a word after', texts`'it'\'s'`, ["'it''s'"]],
    ['a word after that starts outside ASCII', texts`'it'\'été'`, ["'it''été'"]],
    ['a combining mark after', texts`'it'\'ा'`, ["'it''ा'"]],
    ['a digit after that is not ASCII', texts`'it'\'٣'`, ["'it''٣'"]],
    ['only escaped quotes', texts`\'\'`, ["''"]],
    ['a longer string', texts`'C:\'`, ["'C:'"]],
    ['an interpolation after the first quote', texts`'${1}\'`, ["'", "'"]],
  ])('reads an escaped quote as a quote with %s', (_name, sent, javascript) => {
    expect(sent).toEqual(javascript);
  });

  it('gives one text for each literal part', () => {
    expect(texts`a ~ '\d' AND b = ${1} AND c ~ '\s'${2}`).toEqual([
      "a ~ '\\d' AND b = ",
      " AND c ~ '\\s'",
      '',
    ]);
  });

  it.each([
    ['\\b', () => texts`a = ${1} AND b ~ '\bword'`, 1, 'a backspace', '\\u0008'],
    ['\\x68', () => texts`'\x6869'::bytea`, 0, 'the character with the code 68', '\\u0068'],
    ['\\xfF', () => texts`'\\\xfF'`, 0, 'the character with the code fF', '\\u00fF'],
  ])('refuses %s', (written, run, part, character, unicode) => {
    expect(run).toThrow(
      expect.objectContaining({
        code: 'RUNTIME.RAW_SQL_ESCAPE_UNSUPPORTED',
        message: `A raw SQL template contains \`${written}\`, which JavaScript reads as ${character}. Double the backslash to send it to the database: \`\\${written}\`.`,
        nextActions: [
          {
            kind: 'user-choice',
            label: `Write \`\\${written}\`. MySQL and MariaDB read backslashes in a string literal themselves, so write four there. To send ${character}, write \`${unicode}\`.`,
          },
        ],
        meta: { escape: written, part },
      }),
    );
  });

  describe('of an array built by hand', () => {
    const sql = "E'a\\\\nb' ~ '\\bword\\s'";

    it.each([
      ['has no raw', handBuilt([sql, ''])],
      ['has a raw that is a copy', handBuilt([sql, ''], [sql, ''])],
      ['has a raw that is too short', handBuilt([sql, ''], [sql])],
      ['keeps the raw of the text it changed', handBuilt([sql, ''], ["~ '\\\\s'", ''])],
    ])('keeps the text when it %s', (_name, strings) => {
      expect(rawSqlTexts(strings)).toEqual([sql, '']);
    });

    it('refuses a part with no text', () => {
      expect(() => rawSqlTexts(handBuilt(['a', undefined]))).toThrow(
        expect.objectContaining({
          code: 'RUNTIME.ARGUMENT_INVALID',
          meta: { helper: 'raw', argument: 'literal part 1' },
        }),
      );
    });
  });
});

describe('templatePartText', () => {
  it('reads \\b and \\x41 as JavaScript does', () => {
    const strings = ((parts: TemplateStringsArray) => parts)`\b\x41\s`;
    expect(templatePartText(strings, 0)).toBe('\bA\\s');
  });
});
