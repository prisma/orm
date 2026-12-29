type BlockKeyword = 'model' | 'type' | 'enum';

interface UnreadableName {
  readonly code: string;
  readonly message: string;
  readonly start: number;
  readonly end: number;
}

export interface ReadableSchema {
  /** The schema as the parser can read it, with every position unchanged: the spaces Prisma 6 accepts are ordinary ones, and `generator` blocks, which the reader ignores, are empty. */
  readonly text: string;
  /** The names in it that the parser does not read. Nothing else can be said about a schema that has one. */
  readonly unreadable: readonly UnreadableName[];
}

/** The field names Prisma 6 and Prisma 8 both accept. In a composite type, Prisma 6 also accepts one that starts with a digit. */
export const SHARED_FIELD_NAME = /^\p{L}[\p{L}0-9_-]*$/u;

const COMMENT_OR_STRING = /\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|"(?:\\[^\r\n]|[^"\\\r\n])*"?/g;
const BLOCK =
  /(?<=^|[\r\n])([ \t]*(model|type|enum|generator)[ \t]+)([\p{L}0-9_-]+)(\s*\{)([^}]*)\}/gu;
const MEMBER = /^([ \t]*)([\p{L}0-9_-]+)/u;
const MAPPED_NAME = /(?<!@)@map\(\s*(?:name:\s*)?"([^"\\]*)"/;
const NUMBER_WORDS: readonly string[] = ['NaN', 'Infinity'];
const RESERVED_BLOCK_NAMES: readonly string[] = [...NUMBER_WORDS, 'mixin', 'unbound'];
const ACCEPTED_BY_PRISMA6 = 'Prisma 6 accepts this name, and Prisma 8 does not.';
const NEW_NAME_KEEPS_DOCUMENTS =
  'The Prisma 6 client then uses the new name too, so change the Prisma 6 code that uses it. Stored documents stay as they are.';

function blank(text: string): string {
  return text.replace(/[^\r\n]/g, ' ');
}

function blockMessage(keyword: BlockKeyword, name: string): string {
  const edit =
    keyword === 'model'
      ? `Rename the model, and keep its collection with @@map("${name}") if it has no @@map.`
      : `Rename the ${keyword}.`;
  return `${keyword.charAt(0).toUpperCase()}${keyword.slice(1)} "${name}": ${ACCEPTED_BY_PRISMA6} ${edit} ${NEW_NAME_KEEPS_DOCUMENTS}`;
}

function memberMessage(
  keyword: BlockKeyword,
  owner: string,
  name: string,
  mappedName: string | undefined,
): string {
  if (keyword === 'type') {
    const label = `Field "${owner}.${name}": ${ACCEPTED_BY_PRISMA6}`;
    if (
      mappedName !== undefined &&
      SHARED_FIELD_NAME.test(mappedName) &&
      !NUMBER_WORDS.includes(mappedName)
    ) {
      return `${label} Rename the field to "${mappedName}", the name it is stored under, and remove @map, which Prisma 8 does not support on a field of a composite type. ${NEW_NAME_KEEPS_DOCUMENTS}`;
    }
    return `${label} Rename the field, and rename the key in every stored document too, because Prisma 8 supports no @map on a field of a composite type. Neither step is safe alone: where a document and the running Prisma 6 client use different keys, the client does not find the value, and a value it writes back loses the old key. So stop the Prisma 6 app while you rename the keys and deploy the change.`;
  }
  const [subject, kind, stored] =
    keyword === 'enum' ? ['Enum member', 'member', 'value'] : ['Field', 'field', 'name'];
  return `${subject} "${owner}.${name}": ${ACCEPTED_BY_PRISMA6} Rename the ${kind}, and keep its stored ${stored} with @map("${name}") if it has no @map. ${NEW_NAME_KEEPS_DOCUMENTS}`;
}

/** The lines of a block's body that start a member, and not those inside the brackets of an attribute. */
function memberLines(body: string): readonly { readonly line: string; readonly offset: number }[] {
  const lines: { line: string; offset: number }[] = [];
  let depth = 0;
  let offset = 0;
  for (const line of body.split('\n')) {
    if (depth === 0) lines.push({ line, offset });
    for (const character of line) {
      if ('([{'.includes(character)) depth++;
      if (')]}'.includes(character)) depth--;
    }
    offset += line.length + 1;
  }
  return lines;
}

/** Reads what Prisma 6.19.3 accepts and the parser does not where that is possible, and reports each name where it is not, with an edit that Prisma 6.19.3 accepts. */
export function readableSchema(source: string): ReadableSchema {
  const masked = source.replace(COMMENT_OR_STRING, blank);
  const uncommented = source.replace(COMMENT_OR_STRING, (text) =>
    text.startsWith('"') ? text : blank(text),
  );
  const code = masked.replace(/\p{Zs}/gu, ' ');
  const characters = source.split('');
  for (const { index, 0: space } of masked.matchAll(/\p{Zs}/gu)) {
    if (space !== ' ') characters[index] = ' ';
  }
  const blankOut = (start: number, end: number): void => {
    for (let index = start; index < end; index++) {
      if (!/[\r\n]/.test(characters[index] ?? '')) characters[index] = ' ';
    }
  };

  const unreadable: UnreadableName[] = [];
  for (const block of code.matchAll(BLOCK)) {
    const [text, lead = '', keyword = '', name = '', open = '', body = ''] = block;
    const start = block.index + lead.length;
    const bodyStart = start + name.length + open.length;
    if (keyword !== 'model' && keyword !== 'type' && keyword !== 'enum') {
      const isClosed = !body.includes('{');
      if (!isClosed) continue;
      const isNameRead = !RESERVED_BLOCK_NAMES.includes(name);
      if (isNameRead) blankOut(bodyStart, bodyStart + body.length);
      else blankOut(block.index, block.index + text.length);
      continue;
    }
    if (RESERVED_BLOCK_NAMES.includes(name)) {
      unreadable.push({
        code: 'PSL_INVALID_DECLARATION',
        message: blockMessage(keyword, name),
        start,
        end: start + name.length,
      });
    }
    for (const { line, offset } of memberLines(body)) {
      const [, indent = '', member = ''] = MEMBER.exec(line) ?? [];
      const isDigitFirst = keyword === 'type' && /^[0-9]/.test(member);
      if (!isDigitFirst && !NUMBER_WORDS.includes(member)) continue;
      const lineStart = bodyStart + offset;
      const written = uncommented.slice(lineStart, lineStart + line.length);
      unreadable.push({
        code:
          keyword === 'enum' ? 'PSL_INVALID_EXTENSION_BLOCK_MEMBER' : 'PSL_INVALID_MODEL_MEMBER',
        message: memberMessage(keyword, name, member, MAPPED_NAME.exec(written)?.[1]),
        start: lineStart + indent.length,
        end: lineStart + indent.length + member.length,
      });
    }
  }
  return { text: characters.join(''), unreadable };
}
