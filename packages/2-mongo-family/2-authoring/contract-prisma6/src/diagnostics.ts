import type { ContractSourceDiagnostic } from '@internal/config/config-types';
import type { PslSpan } from '@internal/psl-parser';

export type Prisma6MongoDiagnosticCode = `PSL.PRISMA6_MONGO_${Prisma6MongoSubcode}`;

type Prisma6MongoSubcode =
  | 'PROVIDER_MISMATCH'
  | 'ID_INVALID'
  | 'COMPOSITE_ID_UNSUPPORTED'
  | 'NATIVE_TYPE_UNSUPPORTED'
  | 'UPDATED_AT_TYPE_UNSUPPORTED'
  | 'DEFAULT_UNSUPPORTED'
  | 'COMPOSITE_MAP_UNSUPPORTED'
  | 'COMPOSITE_INDEX_PATH_UNSUPPORTED'
  | 'REFERENTIAL_ACTIONS_NOT_APPLIED'
  | 'RELATION_MAP_UNSUPPORTED'
  | 'RELATION_TYPES_NEVER_EQUAL'
  | 'ID_LISTS_NOT_SYNCED'
  | 'MAPPED_ID_LIST_UNSUPPORTED'
  | 'INDEX_ARGUMENT_UNSUPPORTED'
  | 'INDEX_ALREADY_EXISTS'
  | 'INDEX_NAME_DUPLICATE'
  | 'INDEX_NAME_INVALID'
  | 'TEXT_INDEX_LIMIT'
  | 'GENERATED_VALUE_CONFLICT'
  | 'IGNORED_FIELD_REFERENCED'
  | 'SCHEMA_UNSUPPORTED'
  | 'VIEW_UNSUPPORTED'
  | 'UNKNOWN_ATTRIBUTE'
  | 'UNSUPPORTED_TYPE'
  | 'SCHEMA_READ_FAILED'
  | 'CONTRACT_INVALID';

export function prisma6Diagnostic(
  code: Prisma6MongoDiagnosticCode,
  message: string,
  sourceId: string,
  span: PslSpan | undefined,
): ContractSourceDiagnostic {
  return { code, message, sourceId, ...(span !== undefined ? { span } : {}) };
}

interface ParserMessage {
  /** Said instead of the parser's message, where that advises something Prisma 6 does not have. */
  readonly instead?: string;
  readonly edit: string;
}

const PARSER_MESSAGES: Readonly<Record<string, ParserMessage>> = {
  PSL_BACKTICK_STRING_REQUIRES_TAG: {
    instead: 'Prisma 6 has no backtick strings',
    edit: 'Write the text in double quotes.',
  },
  PSL_DUPLICATE_DECLARATION: {
    edit: 'Prisma 6 refuses this too. Rename or remove one of them.',
  },
  PSL_INVALID_ATTRIBUTE_SYNTAX: {
    edit: 'Write an attribute as a name and its arguments, with a comma between two arguments, as in @relation("name", fields: [authorId]).',
  },
  PSL_INVALID_CAPABILITIES_MEMBER: {
    instead: 'Prisma 6 has no capabilities block',
    edit: 'Remove the block.',
  },
  PSL_INVALID_DECLARATION: {
    edit: 'Write the block as in `model User { ... }`, or remove the line.',
  },
  PSL_INVALID_EXTENSION_BLOCK_MEMBER: {
    edit: 'Write one name on a line in an enum, and `name = value` in another block. If the line belongs to a later block, close the block above it with `}`.',
  },
  PSL_INVALID_MODEL_MEMBER: {
    edit: 'Write a field as a name and a type, as in `email String`, `email String?` or `emails String[]`, or remove the line.',
  },
  PSL_INVALID_NAMESPACE_BLOCK: {
    instead: 'Prisma 6 has no namespaces',
    edit: 'Move the declarations out of the block, and remove it.',
  },
  PSL_INVALID_OBJECT_LITERAL: {
    instead: 'Prisma 6 has no values in braces',
    edit: 'Write JSON as quoted text, as in "{}".',
  },
  PSL_INVALID_QUALIFIED_NAME: {
    edit: 'Write the whole name, with no dot but the one in a native type such as @db.ObjectId.',
  },
  PSL_INVALID_QUALIFIED_TYPE: {
    edit: 'Write the name of a Prisma 6 type, which has no dot.',
  },
  PSL_INVALID_TYPES_MEMBER: {
    instead: 'Prisma 6 has no types block',
    edit: 'Remove the block.',
  },
  PSL_UNSUPPORTED_TOP_LEVEL_BLOCK: { edit: 'Remove it.' },
  PSL_UNTERMINATED_BLOCK: { edit: 'Close the block with `}`.' },
  PSL_UNTERMINATED_STRING: { edit: 'Close the text with a double quote on the same line.' },
};

/** What the parser advises about types that Prisma 6 does not have: a namespace and nullable list elements. */
const PRISMA8_TYPE_ADVICE = /; (?:a type may be|use at most one namespace) .*$/;

/** A diagnostic of the parser, which Prisma 8 schemas share, with an edit for a Prisma 6 schema. */
export function parserDiagnostic(
  { code, message }: { readonly code: string; readonly message: string },
  sourceId: string,
  span: PslSpan,
): ContractSourceDiagnostic {
  const known = Object.hasOwn(PARSER_MESSAGES, code) ? PARSER_MESSAGES[code] : undefined;
  const fault = (known?.instead ?? message.replace(PRISMA8_TYPE_ADVICE, '')).replace(/\.$/, '');
  return { code, message: `${fault}. ${known?.edit ?? 'Correct or remove it.'}`, sourceId, span };
}
