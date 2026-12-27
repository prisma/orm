import { type StructuredError, structuredError } from '@internal/utils/structured-error';

const JAVASCRIPT_ESCAPE =
  /\\?\$\\\{|\\(?:0(?!\d)|x[\da-fA-F]{2}|u[\da-fA-F]{4}|u\{0*(?:10[\da-fA-F]{4}|[\da-fA-F]{1,5})\}|[\\`$'"bfnrtv\n\u2028\u2029])/g;
const ANY_ESCAPE = new RegExp(`${JAVASCRIPT_ESCAPE.source}|\\\\`, 'g');

const CHARACTERS: Readonly<Record<string, string>> = {
  b: '\b',
  f: '\f',
  n: '\n',
  r: '\r',
  t: '\t',
  v: '\v',
  0: '\0',
  '\n': '',
  '\u2028': '',
  '\u2029': '',
};

function characterOf(written: string): string {
  if (written.endsWith('$\\{')) return '${';
  const body = written.slice(1);
  if (/^[xu]/.test(body)) {
    return String.fromCodePoint(Number.parseInt(body.replace(/[xu{}]/g, ''), 16));
  }
  return CHARACTERS[body] ?? body;
}

/** A backslash alone between two quotes, as in `ESCAPE '\'`, where neither quote belongs to a longer run of quotes or, as in `'it'\'s'`, is followed by a word. */
const LONE_BACKSLASH = /(?<!['\\])'\\'(?!\\?'|[\p{L}\p{M}\p{N}_])/gu;

function readEscapes(raw: string): string {
  return raw.replace(JAVASCRIPT_ESCAPE, characterOf);
}

function readAsJavaScript(raw: string): string {
  return raw.replace(ANY_ESCAPE, (written) => (written === '\\' ? '' : characterOf(written)));
}

/** The raw text of a part, or `undefined` when the array has none that belongs to the part: an array built by hand may lack `raw`, copy the text into it, or keep it from another text. */
function rawTextOf(strings: TemplateStringsArray, part: number): string | undefined {
  const raw = strings.raw?.[part];
  const text = strings[part];
  if (raw === undefined || text === undefined) return raw;
  return readAsJavaScript(raw) === text ? raw : undefined;
}

/**
 * The text of literal part `part` of a tagged template. An escape JavaScript knows gives the character JavaScript makes of it. Any other backslash is kept, where `strings[part]` drops it. A part without a raw text of its own is returned as it is. `undefined` only when the array holds no text for the part.
 */
export function templatePartText(strings: TemplateStringsArray, part: number): string | undefined {
  const raw = rawTextOf(strings, part);
  return raw === undefined ? strings[part] : readEscapes(raw);
}

function rawSqlText(strings: TemplateStringsArray, part: number): string | undefined {
  const raw = rawTextOf(strings, part);
  if (raw === undefined) return strings[part];
  const refused = raw.match(JAVASCRIPT_ESCAPE)?.find((written) => /^\\[bx]/.test(written));
  if (refused !== undefined) throw refusedEscape(refused, part);
  return readEscapes(raw.replace(LONE_BACKSLASH, () => String.raw`'\\'`));
}

function refusedEscape(written: string, part: number): StructuredError {
  const code = written === '\\b' ? '08' : written.slice(2);
  const character = written === '\\b' ? 'a backspace' : `the character with the code ${code}`;
  return structuredError(
    'RUNTIME.RAW_SQL_ESCAPE_UNSUPPORTED',
    `A raw SQL template contains \`${written}\`, which JavaScript reads as ${character}. Double the backslash to send it to the database: \`\\${written}\`.`,
    {
      why: 'In SQL these characters usually belong to a regular expression or a bytea value, so sending what JavaScript makes of them would silently change the statement.',
      nextActions: [
        {
          kind: 'user-choice',
          label: `Write \`\\${written}\`. MySQL and MariaDB read backslashes in a string literal themselves, so write four there. To send ${character}, write \`\\u00${code}\`.`,
        },
      ],
      meta: { escape: written, part },
    },
  );
}

/** The text of every literal part of a raw SQL template: {@link templatePartText}, except that `\b` and `\x41` are refused and the backslash of `ESCAPE '\'` is kept. Throws rather than send a statement with a part missing. ADR 247. */
export function rawSqlTexts(strings: TemplateStringsArray): readonly string[] {
  return Array.from(strings, (_text, part) => {
    const text = rawSqlText(strings, part);
    if (text !== undefined) return text;
    throw structuredError(
      'RUNTIME.ARGUMENT_INVALID',
      `Literal part ${part} of a raw SQL template has no text.`,
      {
        why: 'The strings array was copied without its `raw` property, and JavaScript gives no other text for a part with an invalid escape such as `\\1`.',
        nextActions: [
          { kind: 'user-choice', label: 'Pass the strings array of the template on unchanged.' },
        ],
        meta: { helper: 'raw', argument: `literal part ${part}` },
      },
    );
  });
}
