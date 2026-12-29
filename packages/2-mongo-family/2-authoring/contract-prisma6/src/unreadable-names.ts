import type { ContractSourceDiagnostic } from '@internal/config/config-types';

type BlockKeyword = 'model' | 'type' | 'enum';

interface UnreadableName {
  readonly code: string;
  readonly message: string;
  readonly start: number;
  readonly end: number;
}

export interface ReadableSchema {
  /** The schema with each unreadable name replaced by one of the same length that the parser reads, so that every position stays the same. */
  readonly text: string;
  readonly unreadable: readonly UnreadableName[];
  /** Puts the names of the schema back into a diagnostic. */
  readonly restore: (diagnostic: ContractSourceDiagnostic) => ContractSourceDiagnostic;
}

const COMMENT_OR_STRING = /\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|"(?:\\[^\r\n]|[^"\\\r\n])*"?/g;
const NAME_PART = '[\\p{L}0-9_-]';
const NUMBER_WORDS: readonly string[] = ['NaN', 'Infinity'];
const RESERVED_BLOCK_NAMES: readonly string[] = [...NUMBER_WORDS, 'mixin', 'unbound'];
const ACCEPTED_BY_PRISMA6 = 'Prisma 6 accepts this name, and Prisma 8 does not.';
const CLIENT_NAME =
  'The Prisma 6 client then uses the new name too, so change the Prisma 6 code that uses it.';

function blank(text: string): string {
  return text.replace(/[^\r\n]/g, ' ');
}

/** A letter the parser reads at the start of a name, for the character that it does not read there. */
function standInFor(name: string): string {
  return `${String.fromCharCode(0xa000 + name.charCodeAt(0))}${name.slice(1)}`;
}

function blockMessage(keyword: BlockKeyword, name: string): string {
  const edit =
    keyword === 'model'
      ? `Rename the model, and keep its collection with @@map("${name}") if it has no @@map.`
      : `Rename the ${keyword}.`;
  return `${keyword.charAt(0).toUpperCase()}${keyword.slice(1)} "${name}": ${ACCEPTED_BY_PRISMA6} ${edit} ${CLIENT_NAME} Stored documents stay as they are.`;
}

function memberMessage(keyword: BlockKeyword, owner: string, name: string): string {
  if (keyword === 'type') {
    return `Field "${owner}.${name}": ${ACCEPTED_BY_PRISMA6} Rename the field, and rename the key in every stored document too, because Prisma 8 supports no @map on a field of a composite type. Neither step is safe alone: where a document and the running Prisma 6 client use different keys, the client does not find the value, and a value it writes back loses the old key. So stop the Prisma 6 app while you rename the keys and deploy the change.`;
  }
  const subject = keyword === 'enum' ? 'Enum member' : 'Field';
  const kind = keyword === 'enum' ? 'member' : 'field';
  return `${subject} "${owner}.${name}": ${ACCEPTED_BY_PRISMA6} Rename the ${kind}, and keep its stored ${keyword === 'enum' ? 'value' : 'name'} with @map("${name}") if it has no @map. ${CLIENT_NAME} Stored documents stay as they are.`;
}

const MEMBER_CODES: Readonly<Record<BlockKeyword, string>> = {
  model: 'PSL_INVALID_MODEL_MEMBER',
  type: 'PSL_INVALID_MODEL_MEMBER',
  enum: 'PSL_INVALID_EXTENSION_BLOCK_MEMBER',
};

/** The first name on each line of a block's body that is not inside brackets. */
function memberNames(body: string): readonly { readonly name: string; readonly offset: number }[] {
  const members: { name: string; offset: number }[] = [];
  let depth = 0;
  let offset = 0;
  for (const line of body.split('\n')) {
    const match = depth === 0 ? new RegExp(`^[ \\t]*(${NAME_PART}+)`, 'u').exec(line) : null;
    const name = match?.[1];
    if (match !== null && name !== undefined) {
      members.push({ name, offset: offset + match[0].length - name.length });
    }
    for (const character of line) {
      if ('([{'.includes(character)) depth++;
      if (')]}'.includes(character)) depth--;
    }
    offset += line.length + 1;
  }
  return members;
}

/**
 * Prisma 6 also separates words with spaces that the parser does not know, such as a no-break space, and accepts names that the parser reads as a number or a keyword. This reads the first as spaces and reports the second, each with an edit Prisma 6.19.3 accepts.
 */
export function readableSchema(source: string): ReadableSchema {
  const masked = source.replace(COMMENT_OR_STRING, blank);
  const code = masked.replace(/\p{Zs}/gu, ' ');
  const characters = source.split('');
  for (const { index, 0: space } of masked.matchAll(/\p{Zs}/gu)) {
    if (space !== ' ') characters[index] = ' ';
  }

  const unreadable: UnreadableName[] = [];
  const replaced = new Set<string>();
  const blocks = new RegExp(
    `(?<![^\\r\\n])([ \\t]*(model|type|enum) +)(${NAME_PART}+)(\\s*\\{)([^}]*)`,
    'gu',
  );
  for (const block of code.matchAll(blocks)) {
    const [, lead = '', keywordText, name = '', open = '', body = ''] = block;
    const keyword: BlockKeyword =
      keywordText === 'model' ? 'model' : keywordText === 'type' ? 'type' : 'enum';
    const start = block.index + lead.length;
    if (RESERVED_BLOCK_NAMES.includes(name)) {
      replaced.add(name);
      unreadable.push({
        code: 'PSL_INVALID_DECLARATION',
        message: blockMessage(keyword, name),
        start,
        end: start + name.length,
      });
    }
    const bodyStart = start + name.length + open.length;
    for (const member of memberNames(body)) {
      const isDigitFirst = keyword === 'type' && /^[0-9]/.test(member.name);
      if (!isDigitFirst && !NUMBER_WORDS.includes(member.name)) continue;
      const memberStart = bodyStart + member.offset;
      if (isDigitFirst) characters[memberStart] = standInFor(member.name).charAt(0);
      else replaced.add(member.name);
      unreadable.push({
        code: MEMBER_CODES[keyword],
        message: memberMessage(keyword, name, member.name),
        start: memberStart,
        end: memberStart + member.name.length,
      });
    }
  }
  for (const name of replaced) {
    const uses = new RegExp(`(?<!${NAME_PART})${name}(?!${NAME_PART})`, 'gu');
    for (const use of code.matchAll(uses)) characters[use.index] = standInFor(name).charAt(0);
  }

  const restoreText = (text: string) =>
    [...replaced].reduce((restored, name) => restored.replaceAll(standInFor(name), name), text);
  return {
    text: characters.join(''),
    unreadable,
    restore: (diagnostic) => ({ ...diagnostic, message: restoreText(diagnostic.message) }),
  };
}
