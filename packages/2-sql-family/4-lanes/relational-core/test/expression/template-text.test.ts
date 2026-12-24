import { isStructuredError } from '@internal/utils/structured-error';
import { describe, expect, it } from 'vitest';
import { templateTexts } from '../../src/template-text';

const textsOf = (strings: TemplateStringsArray, ..._values: unknown[]) =>
  templateTexts('raw SQL', strings);

function refusalOf(strings: TemplateStringsArray, ..._values: unknown[]) {
  try {
    templateTexts('raw SQL', strings);
  } catch (error) {
    if (isStructuredError(error)) return error;
    throw error;
  }
  throw new Error('expected the template to be refused');
}

describe('templateTexts', () => {
  it.each([
    ['a regular expression class', textsOf`'\s+\d\w'`, "'\\s+\\d\\w'"],
    ['a back reference', textsOf`'\1\2'`, "'\\1\\2'"],
    ['a digit after \\0', textsOf`'\01'`, "'\\01'"],
    ['an incomplete \\x', textsOf`'(\w)\x'`, "'(\\w)\\x'"],
    ['an incomplete \\u', textsOf`\unicode`, '\\unicode'],
    ['an incomplete \\u{', textsOf`\u{zz}`, '\\u{zz}'],
    ['a doubled backslash', textsOf`E'a\\nb' '\\x61' '\\\\'`, "E'a\\nb' '\\x61' '\\\\'"],
    ['an escaped backtick', textsOf`\`id\``, '`id`'],
    ['an escaped dollar', textsOf`'\${x}' '^a\$'`, "'$" + "{x}' '^a$'"],
    [
      'a line break typed in the template',
      textsOf`a
b`,
      'a\nb',
    ],
  ])('sends %s', (_name, texts, sent) => {
    expect(texts).toEqual([sent]);
  });

  it('gives one text for each literal part', () => {
    expect(textsOf`a ~ '\d' AND b = ${1} AND c ~ '\s'${2}`).toEqual([
      "a ~ '\\d' AND b = ",
      " AND c ~ '\\s'",
      '',
    ]);
  });

  it.each([
    ['\\n', refusalOf`'\n'`],
    ['\\r', refusalOf`'\r'`],
    ['\\t', refusalOf`'\t'`],
    ['\\b', refusalOf`'\bword'`],
    ['\\f', refusalOf`'\f'`],
    ['\\v', refusalOf`'\v'`],
    ['\\0', refusalOf`'\0'`],
    ["\\'", refusalOf`'it\'s'`],
    ['\\"', refusalOf`'{\"a\": 1}'`],
    ['\\x61', refusalOf`'\x6162'`],
    ['\\u0041', refusalOf`'\u0041'`],
    ['\\u{1F600}', refusalOf`'\u{1F600}'`],
    [
      '\\\n',
      refusalOf`a \
b`,
    ],
  ])('refuses %j, which JavaScript reads as another character', (written, error) => {
    expect(error).toMatchObject({
      code: 'RUNTIME.TEMPLATE_ESCAPE_AMBIGUOUS',
      meta: { template: 'raw SQL', escape: written, part: 0 },
    });
  });

  it('says how to write either meaning', () => {
    const error = refusalOf`a = ${1} AND b = 'x\ny'`;
    expect({ message: error.message, why: error.why, fix: error.fix, meta: error.meta }).toEqual({
      message:
        'A raw SQL template contains `\\n`, which could mean the characters as written or the one JavaScript reads them as.',
      why: 'A backslash in the template is sent as written. JavaScript gives `\\n` a meaning of its own, so sending the backslash could silently change what the text means.',
      fix: 'To send the backslash, double it: `\\\\n`. To send the character JavaScript means, type that character in the template or pass it as an interpolated value.',
      meta: { template: 'raw SQL', escape: '\\n', part: 1 },
    });
  });
});
