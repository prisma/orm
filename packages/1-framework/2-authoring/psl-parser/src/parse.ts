import type { PslParserOptions } from '@internal/config/config-types';
import type { PslDiagnosticCode } from '@internal/framework-components/psl-ast';
import { UNSPECIFIED_PSL_NAMESPACE_ID } from '@internal/framework-components/psl-ast';
import type { PslDiagnostic } from './diagnostic';
import { PslSources, SourceFile } from './source-file';
import { DocumentAst } from './syntax/ast/declarations';
import type { GreenNode } from './syntax/green';
import { GreenNodeBuilder } from './syntax/green-builder';
import { createSyntaxTree } from './syntax/red';
import type { SyntaxKind } from './syntax/syntax-kind';
import { isTerminatedStringLiteral, type Token, Tokenizer, type TokenKind } from './tokenizer';

export type ParseDiagnostic = PslDiagnostic;

export interface ParseResult {
  readonly document: DocumentAst;
  readonly diagnostics: readonly ParseDiagnostic[];
  readonly sources: PslSources;
}

const TRIVIA_KINDS: ReadonlySet<TokenKind> = new Set<TokenKind>([
  'Whitespace',
  'Newline',
  'Comment',
]);

/**
 * The source span of a token, captured eagerly so it stays valid after the
 * cursor advances past the token it points at.
 */
export interface DiagnosticMark {
  readonly offset: number;
  readonly length: number;
}

/**
 * The fault-tolerant parser substrate the parse functions below drive. Trivia is flushed
 * into the enclosing open node, so every child node spans exactly its first
 * through last significant token.
 */
export class Cursor {
  readonly #tokenizer: Tokenizer;
  readonly #sourceFile: SourceFile;
  readonly #builder = new GreenNodeBuilder();
  readonly #diagnostics: ParseDiagnostic[] = [];
  #offset = 0;
  #depth = 0;

  constructor(filename: string, source: string) {
    this.#tokenizer = new Tokenizer(source);
    this.#sourceFile = new SourceFile(filename, source);
  }

  get diagnostics(): readonly ParseDiagnostic[] {
    return this.#diagnostics;
  }

  get sourceFile(): SourceFile {
    return this.#sourceFile;
  }

  peekKind(ahead = 0): TokenKind {
    return this.peekToken(ahead).kind;
  }

  peekToken(ahead = 0): Token {
    let rawIndex = 0;
    let remaining = ahead;
    for (;;) {
      const token = this.#tokenizer.peek(rawIndex);
      if (token.kind === 'Eof') return token;
      if (TRIVIA_KINDS.has(token.kind)) {
        rawIndex++;
        continue;
      }
      if (remaining === 0) return token;
      remaining--;
      rawIndex++;
    }
  }

  newlineBefore(ahead = 0): boolean {
    let rawIndex = 0;
    let remaining = ahead;
    let newline = false;
    for (;;) {
      const token = this.#tokenizer.peek(rawIndex);
      if (token.kind === 'Eof') return newline;
      if (TRIVIA_KINDS.has(token.kind)) {
        if (token.kind === 'Newline' || (token.kind === 'Comment' && /[\r\n]/.test(token.text))) {
          newline = true;
        }
        rawIndex++;
        continue;
      }
      if (remaining === 0) return newline;
      remaining--;
      newline = false;
      rawIndex++;
    }
  }

  /** Span of the significant token `lookahead` positions ahead (`mark(0)` = the next). */
  mark(lookahead = 0): DiagnosticMark {
    let rawIndex = 0;
    let offset = this.#offset;
    let remaining = lookahead;
    for (;;) {
      const token = this.#tokenizer.peek(rawIndex);
      if (token.kind === 'Eof') {
        return { offset, length: token.text.length };
      }
      if (!TRIVIA_KINDS.has(token.kind) && remaining === 0) {
        return { offset, length: token.text.length };
      }
      if (!TRIVIA_KINDS.has(token.kind)) {
        remaining--;
      }
      offset += token.text.length;
      rawIndex++;
    }
  }

  /**
   * Zero-width mark just past the last consumed significant token — anchors an
   * "expected here" diagnostic, e.g. the `{` missing after a declaration's name.
   */
  markAfterLastToken(): DiagnosticMark {
    return { offset: this.#offset, length: 0 };
  }

  startNode(kind: SyntaxKind): void {
    if (this.#depth > 0) {
      this.flushTrivia();
    }
    this.#builder.startNode(kind);
    this.#depth++;
  }

  finishNode(): GreenNode {
    this.#depth--;
    return this.#builder.finishNode();
  }

  bump(): Token {
    this.flushTrivia();
    const token = this.#tokenizer.peek();
    if (token.kind === 'Eof') return token;
    this.#builder.token(token.kind, token.text);
    this.#advance();
    return token;
  }

  recoverToSyncPoint(): void {
    for (;;) {
      const token = this.#tokenizer.peek();
      if (token.kind === 'Eof' || token.kind === 'Newline' || token.kind === 'RBrace') {
        return;
      }
      this.#builder.token(token.kind, token.text);
      this.#advance();
    }
  }

  flushTrivia(): void {
    for (;;) {
      const token = this.#tokenizer.peek();
      if (!TRIVIA_KINDS.has(token.kind)) return;
      this.#builder.token(token.kind, token.text);
      this.#advance();
    }
  }

  diagnostic(code: PslDiagnosticCode, message: string, mark: DiagnosticMark): void {
    const start = mark.offset;
    const end = start + mark.length;
    this.#diagnostics.push({
      filename: this.#sourceFile.filename,
      code,
      message,
      range: {
        start: this.#sourceFile.positionAt(start),
        end: this.#sourceFile.positionAt(end),
      },
    });
  }

  #advance(): void {
    this.#offset += this.#tokenizer.next().text.length;
  }
}

function parseIdentifier(cursor: Cursor): void {
  cursor.startNode('Identifier');
  cursor.bump();
  cursor.finishNode();
}

/**
 * Returns `undefined` when the next significant token does not start a
 * recognised expression, leaving recovery to the caller.
 */
export function parseExpression(cursor: Cursor): GreenNode | undefined {
  return (
    parseStringLiteralExpr(cursor) ??
    parseNumberLiteralExpr(cursor) ??
    parseArrayLiteral(cursor) ??
    parseObjectLiteralExpr(cursor) ??
    parseTaggedLiteral(cursor) ??
    parseFunctionCall(cursor) ??
    parsePathExpr(cursor) ??
    parseBooleanLiteralExpr(cursor) ??
    parseIdentifierExpr(cursor)
  );
}

/** A string literal outside a tagged literal, where a backtick string is refused. */
export function parseStringLiteralExpr(cursor: Cursor): GreenNode | undefined {
  if (cursor.peekKind() !== 'StringLiteral') return undefined;
  if (cursor.peekToken().text.startsWith('`')) {
    cursor.diagnostic(
      'PSL_BACKTICK_STRING_REQUIRES_TAG',
      'A backtick string must follow a tag, as in tag`...`.',
      cursor.mark(),
    );
  }
  return parseStringLiteral(cursor);
}

function parseStringLiteral(cursor: Cursor): GreenNode {
  const stringMark = cursor.mark();
  const text = cursor.peekToken().text;
  cursor.startNode('StringLiteralExpr');
  cursor.bump();
  if (!isTerminatedStringLiteral(text)) {
    cursor.diagnostic('PSL_UNTERMINATED_STRING', 'Unterminated string literal', stringMark);
  }
  return cursor.finishNode();
}

export function parseNumberLiteralExpr(cursor: Cursor): GreenNode | undefined {
  if (cursor.peekKind() !== 'NumberLiteral') return undefined;
  cursor.startNode('NumberLiteralExpr');
  cursor.bump();
  return cursor.finishNode();
}

/**
 * Parses a namespace-qualified name `[space ':']? Ident ('.' Ident)*`. The
 * caller guarantees a leading `Ident`.
 *
 * Parsing the whole chain up front lets a position decide
 * constructor-vs-reference by peeking exactly one token for `(`, with no scan of
 * the dotted chain's length.
 */
export function parseQualifiedName(cursor: Cursor): void {
  cursor.startNode('QualifiedName');
  parseIdentifier(cursor); // first segment: the space, namespace, or bare name
  parseQualifiedSegments(cursor, 'Colon');
  parseQualifiedSegments(cursor, 'Dot');
  cursor.finishNode();
}

/**
 * A well-formed name carries at most one colon space and one dot namespace, so
 * each separator past the first of its kind reports `PSL_INVALID_QUALIFIED_NAME`.
 * The separator is consumed regardless, keeping the lossless round-trip intact.
 */
function parseQualifiedSegments(cursor: Cursor, separator: 'Colon' | 'Dot'): void {
  let seen = 0;
  while (cursor.peekKind() === separator && !cursor.newlineBefore()) {
    seen++;
    const separatorMark = cursor.mark();
    cursor.bump();
    if (seen > 1) {
      cursor.diagnostic(
        'PSL_INVALID_QUALIFIED_NAME',
        'Qualified name has too many segments',
        separatorMark,
      );
    }
    if (cursor.peekKind() === 'Ident' && !cursor.newlineBefore()) {
      parseIdentifier(cursor);
    } else {
      reportMissingSegment(cursor);
    }
  }
}

function reportMissingSegment(cursor: Cursor): void {
  cursor.diagnostic(
    'PSL_INVALID_QUALIFIED_NAME',
    'Qualified name is missing a name after the separator',
    cursor.markAfterLastToken(),
  );
}

/**
 * Whether the next tokens open a tagged literal: a bare `Ident` or a
 * namespace-qualified `Ident.Ident`, then a string. Trivia may sit anywhere
 * between them. Bounded like {@link isCallAhead}.
 */
function isTaggedLiteralAhead(cursor: Cursor): boolean {
  if (cursor.peekKind() !== 'Ident') return false;
  if (cursor.peekKind(1) === 'StringLiteral') return true;
  return (
    cursor.peekKind(1) === 'Dot' &&
    cursor.peekKind(2) === 'Ident' &&
    cursor.peekKind(3) === 'StringLiteral'
  );
}

/** Parses `` tag`body` ``, `tag"body"`, or `tag'body'`: a qualified name, then a string literal. */
export function parseTaggedLiteral(cursor: Cursor): GreenNode | undefined {
  if (!isTaggedLiteralAhead(cursor)) return undefined;
  cursor.startNode('TaggedLiteral');
  parseQualifiedName(cursor);
  parseStringLiteral(cursor);
  return cursor.finishNode();
}

// Ordering among the `Ident`-leading alternatives is load-bearing: the
// `LParen`/`Dot` lookahead of `parseCall` must win before the boolean check, so
// `true(` stays a function call named `true` rather than a boolean literal.
export function parseBooleanLiteralExpr(cursor: Cursor): GreenNode | undefined {
  if (cursor.peekKind() !== 'Ident') return undefined;
  const text = cursor.peekToken().text;
  if (text !== 'true' && text !== 'false') return undefined;
  cursor.startNode('BooleanLiteralExpr');
  cursor.bump();
  return cursor.finishNode();
}

export function parseIdentifierExpr(cursor: Cursor): GreenNode | undefined {
  if (cursor.peekKind() !== 'Ident') return undefined;
  cursor.startNode('Identifier');
  cursor.bump();
  return cursor.finishNode();
}

export function parseArrayLiteral(cursor: Cursor): GreenNode | undefined {
  if (cursor.peekKind() !== 'LBracket') return undefined;
  cursor.startNode('ArrayLiteral');
  cursor.bump();
  while (cursor.peekKind() !== 'RBracket' && cursor.peekKind() !== 'Eof') {
    const element = parseExpression(cursor);
    if (!element) break;
    if (cursor.peekKind() === 'Comma') {
      cursor.bump();
    } else {
      break;
    }
  }
  if (cursor.peekKind() === 'RBracket') {
    cursor.bump();
  }
  return cursor.finishNode();
}

export function parseObjectLiteralExpr(cursor: Cursor): GreenNode | undefined {
  if (cursor.peekKind() !== 'LBrace') return undefined;
  const braceMark = cursor.mark();
  cursor.startNode('ObjectLiteralExpr');
  cursor.bump();
  while (cursor.peekKind() !== 'RBrace' && cursor.peekKind() !== 'Eof') {
    parseObjectField(cursor);
    if (cursor.peekKind() === 'Comma') {
      cursor.bump();
    } else if (cursor.peekKind() === 'Ident') {
      // A following identifier key with no comma re-enters the loop; the next
      // parseObjectField consumes ≥1 token, so progress is guaranteed.
      cursor.diagnostic(
        'PSL_INVALID_OBJECT_LITERAL',
        'Expected "," between object-literal fields',
        cursor.markAfterLastToken(),
      );
    } else {
      break;
    }
  }
  if (cursor.peekKind() === 'RBrace') {
    cursor.bump();
  } else {
    cursor.diagnostic('PSL_INVALID_OBJECT_LITERAL', 'Unterminated object literal', braceMark);
  }
  return cursor.finishNode();
}

export function parseObjectField(cursor: Cursor): GreenNode {
  cursor.startNode('ObjectField');
  const keyMark = cursor.mark();
  const keyText = cursor.peekToken().text;
  if (cursor.peekKind() === 'Ident') {
    parseIdentifier(cursor);
  } else if (cursor.peekKind() === 'StringLiteral') {
    // A string-literal key (e.g. `{ "length": 35 }`) is accepted; its logical
    // name is the unquoted string.
    parseStringLiteralExpr(cursor);
  }
  if (cursor.peekKind() === 'Colon') {
    cursor.bump(); // Colon
    const value = parseExpression(cursor);
    if (!value) {
      cursor.diagnostic('PSL_INVALID_OBJECT_LITERAL', 'Expected a value after ":"', cursor.mark());
    }
  } else {
    cursor.diagnostic('PSL_INVALID_OBJECT_LITERAL', `Expected ":" after "${keyText}"`, keyMark);
    const followsWithKey = cursor.peekKind() === 'Ident' && cursor.peekKind(1) === 'Colon';
    if (!followsWithKey) {
      parseExpression(cursor); // best-effort: consume a value if one follows
    }
  }
  return cursor.finishNode();
}

interface DottedChain {
  readonly length: number;
  readonly trailingDot: boolean;
}

/**
 * The dotted chain `Ident ('.' Ident)*` at the cursor, which stays on one line. `length` counts its
 * significant tokens: 1 for `a`, 3 for `a.b`, 5 for `a.b.c`; 0 when no `Ident` is next.
 * `trailingDot` marks a chain that ends in a `.` with no name after it, as in `auth.`.
 */
function dottedChain(cursor: Cursor): DottedChain {
  if (cursor.peekKind() !== 'Ident') return { length: 0, trailingDot: false };
  let length = 1;
  while (cursor.peekKind(length) === 'Dot' && !cursor.newlineBefore(length)) {
    if (cursor.peekKind(length + 1) !== 'Ident' || cursor.newlineBefore(length + 1)) {
      return { length, trailingDot: true };
    }
    length += 2;
  }
  return { length, trailingDot: false };
}

/**
 * Whether the next tokens open a call: a dotted chain followed by `(`, such as
 * `autoincrement(`, `temporal.updatedAt(` or `address.geo.lat(`. A dotted chain
 * with no `(` after it, like `a.b`, is a path, not a call.
 */
function isCallAhead(cursor: Cursor): boolean {
  const chain = dottedChain(cursor);
  return chain.length > 0 && !chain.trailingDot && cursor.peekKind(chain.length) === 'LParen';
}

/**
 * Parses a function/constructor call — bare `autoincrement()` or dotted
 * `address.city(sort: Asc)`. A dotted callee is a `PathExpr`, the node the same
 * chain gets without the call, so `address.city` has one shape whether or not
 * it is called; a bare callee is a `QualifiedName`. Returns `undefined` unless
 * {@link isCallAhead} confirms a trailing `(`, so the `parseExpression` chain
 * falls through to the path, boolean and bare-identifier forms.
 */
export function parseFunctionCall(cursor: Cursor): GreenNode | undefined {
  if (!isCallAhead(cursor)) return undefined;
  const chain = dottedChain(cursor);
  cursor.startNode('FunctionCall');
  if (chain.length > 1) {
    parsePath(cursor, chain);
  } else {
    parseQualifiedName(cursor);
  }
  if (cursor.peekKind() === 'LParen') {
    parseParenArgs(cursor);
  }
  return cursor.finishNode();
}

/**
 * Parses a member path `Ident ('.' Ident)+` that is neither a call nor the tag
 * of a tagged literal, such as `address.city` in `@@index([address.city])`. A
 * path that ends in a `.` keeps the dot and reports the missing name, as in
 * `auth.` while the member is still being typed.
 */
export function parsePathExpr(cursor: Cursor): GreenNode | undefined {
  const chain = dottedChain(cursor);
  if (chain.length < 3 && !chain.trailingDot) return undefined;
  return parsePath(cursor, chain);
}

function parsePath(cursor: Cursor, chain: DottedChain): GreenNode {
  cursor.startNode('PathExpr');
  parseIdentifier(cursor);
  for (let consumed = 1; consumed < chain.length; consumed += 2) {
    cursor.bump();
    parseIdentifier(cursor);
  }
  if (chain.trailingDot) {
    cursor.bump();
    reportMissingSegment(cursor);
  }
  return cursor.finishNode();
}

/** Parses a parenthesised, comma-separated `AttributeArg` list into the currently open node. */
function parseParenArgs(cursor: Cursor): void {
  cursor.bump();
  while (cursor.peekKind() !== 'RParen' && cursor.peekKind() !== 'Eof') {
    parseAttributeArg(cursor);
    if (cursor.peekKind() === 'Comma') {
      cursor.bump();
    } else {
      break;
    }
  }
  if (cursor.peekKind() === 'RParen') {
    cursor.bump();
  }
}

export function parseAttributeArg(cursor: Cursor): void {
  const kind = cursor.peekKind();
  if (
    kind !== 'Ident' &&
    kind !== 'StringLiteral' &&
    kind !== 'NumberLiteral' &&
    kind !== 'LBracket' &&
    kind !== 'LBrace'
  ) {
    return;
  }
  cursor.startNode('AttributeArg');
  if (cursor.peekKind() === 'Ident' && cursor.peekKind(1) === 'Colon') {
    parseIdentifier(cursor);
    cursor.bump();
  }
  parseArgValue(cursor);
  cursor.finishNode();
}

function parseArgValue(cursor: Cursor): void {
  parseExpression(cursor);
}

export function parseAttributeArgList(cursor: Cursor): GreenNode {
  cursor.startNode('AttributeArgList');
  parseParenArgs(cursor);
  return cursor.finishNode();
}

const LIST_CLOSERS: Partial<Record<SyntaxKind, TokenKind>> = {
  AttributeArgList: 'RParen',
  FunctionCall: 'RParen',
  ArrayLiteral: 'RBracket',
  ObjectLiteralExpr: 'RBrace',
};

function isUnclosed(node: GreenNode): boolean {
  const closer = LIST_CLOSERS[node.kind];
  if (closer === undefined) {
    return node.children.some((child) => child.type === 'node' && isUnclosed(child));
  }
  const last = node.children.at(-1);
  return last?.type !== 'token' || last.kind !== closer;
}

function consumeLeftover(
  cursor: Cursor,
  code: PslDiagnosticCode,
  place: string,
  diagnosticsBefore: number,
): boolean {
  const kind = cursor.peekKind();
  if (kind === 'Eof' || kind === 'RBrace' || cursor.newlineBefore()) return false;
  if (cursor.diagnostics.length === diagnosticsBefore) {
    cursor.diagnostic(code, `Unexpected "${cursor.peekToken().text}" in ${place}`, cursor.mark());
  }
  cursor.recoverToSyncPoint();
  return true;
}

export function parseAttribute(cursor: Cursor): GreenNode {
  const isBlockAttribute = cursor.peekKind() === 'DoubleAt';
  const attributeMark = cursor.mark();
  const diagnosticsBefore = cursor.diagnostics.length;
  cursor.startNode(isBlockAttribute ? 'ModelAttribute' : 'FieldAttribute');
  cursor.bump();
  if (cursor.peekKind() === 'Ident') {
    parseQualifiedName(cursor);
  } else {
    cursor.diagnostic('PSL_INVALID_ATTRIBUTE_SYNTAX', 'Attribute name expected', attributeMark);
  }
  if (cursor.peekKind() === 'LParen' && isUnclosed(parseAttributeArgList(cursor))) {
    consumeLeftover(
      cursor,
      'PSL_INVALID_ATTRIBUTE_SYNTAX',
      'attribute arguments',
      diagnosticsBefore,
    );
  }
  return cursor.finishNode();
}

/**
 * A type annotation: `QualifiedName (argList)? (?)? ([])? (?)?`, e.g.
 * `pgvector.Vector(1536)?[]?`. The two `?` positions are distinct axes: a `?`
 * before `[]` makes the list elements nullable; a `?` after `[]` makes the
 * list itself nullable. Without a `[]`, a single `?` is the field-level
 * optional (`Foo?`), so a second `?` (`Foo??`) is malformed. When the field
 * has no type, no node is emitted — a missing type is the absence of a
 * `TypeAnnotation`, not a zero-width one.
 */
export function parseTypeAnnotation(cursor: Cursor, memberCode: PslDiagnosticCode): void {
  const kind = cursor.peekKind();
  if (kind !== 'Ident' && kind !== 'LBracket' && kind !== 'Question') {
    return;
  }
  cursor.startNode('TypeAnnotation');
  if (cursor.peekKind() === 'Ident') {
    parseQualifiedName(cursor);
    const diagnosticsBefore = cursor.diagnostics.length;
    if (
      cursor.peekKind() === 'LParen' &&
      isUnclosed(parseAttributeArgList(cursor)) &&
      consumeLeftover(cursor, memberCode, 'type arguments', diagnosticsBefore)
    ) {
      cursor.finishNode();
      return;
    }
  }
  const hasLeadingQuestion = cursor.peekKind() === 'Question';
  if (hasLeadingQuestion) {
    cursor.bump();
  }
  let isListType = false;
  if (cursor.peekKind() === 'LBracket') {
    isListType = true;
    cursor.bump();
    if (cursor.peekKind() === 'RBracket') {
      cursor.bump();
    }
  }
  // A trailing `?` is the list/field axis. It is redundant only when a leading
  // `?` already consumed the field axis and no `[]` separates the two.
  let trailingAllowed = isListType || !hasLeadingQuestion;
  while (cursor.peekKind() === 'Question') {
    if (!trailingAllowed) {
      cursor.diagnostic(
        memberCode,
        'Unexpected "?"; a type may be optional (`Foo?`), a list (`Foo[]`), have nullable elements (`Foo?[]`), or both (`Foo?[]?`)',
        cursor.mark(),
      );
    }
    cursor.bump();
    trailingAllowed = false;
  }
  cursor.finishNode();
}

type MemberParser = (cursor: Cursor) => void;

/**
 * Parses a full PSL document. Never throws — malformed input yields diagnostics
 * and a recovered tree, not an exception.
 */
export function parse(
  source: string,
  filename: string,
  options: PslParserOptions = {},
): ParseResult {
  const cursor = new Cursor(filename, source);
  const green = parseDocument(cursor, options);
  const root = createSyntaxTree(green);
  const document = DocumentAst.cast(root) ?? new DocumentAst(root);
  const sources = new PslSources([[document.syntax, cursor.sourceFile]]);
  return { document, diagnostics: cursor.diagnostics, sources };
}

function parseDocument(cursor: Cursor, options: PslParserOptions): GreenNode {
  cursor.startNode('Document');
  while (cursor.peekKind() !== 'Eof') {
    parseDeclaration(cursor, false, options);
  }
  cursor.flushTrivia(); // attach trailing trivia so the round-trip stays lossless
  return cursor.finishNode();
}

const CAPABILITIES_KEYWORD = 'capabilities';

const RESERVED_BLOCK_KEYWORDS: ReadonlySet<string> = new Set([
  'model',
  'namespace',
  'type',
  'types',
  CAPABILITIES_KEYWORD,
]);

const MIXIN_KEYWORD = 'mixin';

const KEYWORDS_WITHOUT_MIXINS: ReadonlySet<string> = new Set(['namespace', 'types', MIXIN_KEYWORD]);

function isMixinHeaderAhead(cursor: Cursor): boolean {
  return (
    cursor.peekKind() === 'Ident' &&
    cursor.peekKind(1) === 'Ident' &&
    cursor.peekToken(1).text === MIXIN_KEYWORD
  );
}

function keywordIs(cursor: Cursor, keyword: string): boolean {
  return cursor.peekKind() === 'Ident' && cursor.peekToken().text === keyword;
}

/**
 * Each alternative is a no-op on non-match, consuming nothing, so the
 * forward-only cursor is never left half-consumed by a rejected alternative.
 * Recovery runs via the `if (!node)` tail rather than as a `??` arm, because it
 * appends raw tokens to the open parent instead of returning a child node.
 */
function parseDeclaration(
  cursor: Cursor,
  insideNamespace: boolean,
  options: PslParserOptions,
): void {
  if (isMixinHeaderAhead(cursor)) {
    parseMixinDeclaration(cursor, options);
    return;
  }
  const name = cursor.peekKind(1) === 'Ident' ? cursor.peekToken(1).text : '';
  if (insideNamespace && keywordIs(cursor, 'namespace')) {
    cursor.diagnostic(
      'PSL_INVALID_NAMESPACE_BLOCK',
      `Recursive "namespace ${name}" block is not allowed; namespace blocks may not nest`,
      cursor.mark(),
    );
  } else if (insideNamespace && keywordIs(cursor, 'types')) {
    cursor.diagnostic(
      'PSL_INVALID_NAMESPACE_BLOCK',
      '`types` blocks must be declared at the document top level, not inside a namespace block',
      cursor.mark(),
    );
  } else if (insideNamespace && keywordIs(cursor, CAPABILITIES_KEYWORD)) {
    cursor.diagnostic(
      'PSL_INVALID_NAMESPACE_BLOCK',
      'A capabilities block lists what the whole contract requires, so it is written at the top level, not inside a namespace',
      cursor.mark(),
    );
  } else if (keywordIs(cursor, 'namespace') && name === UNSPECIFIED_PSL_NAMESPACE_ID) {
    cursor.diagnostic(
      'PSL_INVALID_NAMESPACE_BLOCK',
      `Namespace name "${UNSPECIFIED_PSL_NAMESPACE_ID}" is reserved for the parser-synthesised bucket for top-level declarations`,
      cursor.mark(1),
    );
  }

  const node =
    parseModel(cursor) ??
    parseNamespace(cursor, options) ??
    parseCompositeType(cursor) ??
    parseTypesBlock(cursor) ??
    parseCapabilitiesBlock(cursor) ??
    parseGenericBlock(cursor, options);
  if (!node) {
    parseUnsupportedTopLevel(cursor);
  }
}

/**
 * Reports only the first missing piece — a missing name suppresses the
 * missing-brace diagnostic. `nameRequired` is false only for the `types` block.
 */
function parseBlock(
  cursor: Cursor,
  kind: SyntaxKind,
  nameRequired: boolean,
  parseMember: MemberParser,
): GreenNode {
  const keyword = cursor.peekToken().text;
  const keywordMark = cursor.mark();
  cursor.startNode(kind);
  cursor.bump();
  const hasName = nameRequired && cursor.peekKind() === 'Ident';
  if (hasName) {
    parseIdentifier(cursor);
  }
  if (nameRequired && !hasName) {
    cursor.diagnostic('PSL_INVALID_DECLARATION', `Expected a name after "${keyword}"`, keywordMark);
  } else if (cursor.peekKind() !== 'LBrace') {
    cursor.diagnostic(
      'PSL_INVALID_DECLARATION',
      `Expected "{" to open the "${keyword}" block`,
      cursor.markAfterLastToken(),
    );
  }
  if (cursor.peekKind() === 'LBrace') {
    parseBlockBody(cursor, parseMember);
  } else {
    cursor.recoverToSyncPoint();
  }
  return cursor.finishNode();
}

export function parseModel(cursor: Cursor): GreenNode | undefined {
  if (!keywordIs(cursor, 'model')) return undefined;
  return parseBlock(cursor, 'ModelDeclaration', true, parseModelMember);
}

function parseMixinDeclaration(cursor: Cursor, options: PslParserOptions): GreenNode {
  const keyword = cursor.peekToken().text;
  const keywordMark = cursor.mark();
  const mixinMark = cursor.mark(1);
  cursor.startNode('MixinDeclaration');
  // The block keyword, then the word `mixin`.
  cursor.bump();
  cursor.bump();
  const hasName =
    cursor.peekKind() === 'Ident' && (!cursor.newlineBefore() || cursor.peekKind(1) === 'LBrace');
  if (hasName) {
    parseIdentifier(cursor);
  }
  const hasBody = cursor.peekKind() === 'LBrace';
  if (KEYWORDS_WITHOUT_MIXINS.has(keyword)) {
    cursor.diagnostic(
      'PSL_INVALID_DECLARATION',
      `A mixin cannot be declared for "${keyword}"`,
      keywordMark,
    );
  } else if (!hasName) {
    cursor.diagnostic(
      'PSL_INVALID_DECLARATION',
      `Expected a mixin name after "${MIXIN_KEYWORD}"`,
      mixinMark,
    );
  } else if (!hasBody) {
    cursor.diagnostic(
      'PSL_INVALID_DECLARATION',
      `Expected "{" to open the "${keyword} ${MIXIN_KEYWORD}" block`,
      cursor.markAfterLastToken(),
    );
  }
  if (hasBody) {
    parseBlockBody(cursor, mixinMemberParser(keyword, options));
  } else {
    cursor.recoverToSyncPoint();
  }
  return cursor.finishNode();
}

function mixinMemberParser(keyword: string, options: PslParserOptions): MemberParser {
  if (keyword === 'namespace') return (inner) => parseDeclaration(inner, true, options);
  if (keyword === 'types') return parseNamedTypeMember;
  if (keyword === CAPABILITIES_KEYWORD) return capabilitiesMemberParser();
  if (keyword === 'model' || keyword === 'type') return parseModelMember;
  return genericBlockMemberParser(keyword, options);
}

/**
 * Excluding the reserved keywords keeps a malformed reserved block (e.g. `model
 * {` with no name) routed to its dedicated parser. The generic keyword set is
 * open, so a bare identifier with no brace (e.g. `oops`) is read as an unfinished
 * custom declaration rather than unsupported content.
 */
export function parseGenericBlock(
  cursor: Cursor,
  options: PslParserOptions,
): GreenNode | undefined {
  if (cursor.peekKind() !== 'Ident') return undefined;
  const keyword = cursor.peekToken().text;
  if (RESERVED_BLOCK_KEYWORDS.has(keyword)) return undefined;
  const hasName = cursor.peekKind(1) === 'Ident' && cursor.peekKind(2) === 'LBrace';
  cursor.startNode('GenericBlockDeclaration');
  cursor.bump();
  if (hasName) {
    parseIdentifier(cursor);
  }
  if (cursor.peekKind() === 'LBrace') {
    parseBlockBody(cursor, genericBlockMemberParser(keyword, options));
  } else {
    cursor.diagnostic(
      'PSL_INVALID_DECLARATION',
      `Expected "{" to open the "${keyword}" block`,
      cursor.markAfterLastToken(),
    );
    cursor.recoverToSyncPoint();
  }
  return cursor.finishNode();
}

export function parseNamespace(cursor: Cursor, options: PslParserOptions): GreenNode | undefined {
  if (!keywordIs(cursor, 'namespace')) return undefined;
  return parseBlock(cursor, 'Namespace', true, (inner) => parseDeclaration(inner, true, options));
}

export function parseCompositeType(cursor: Cursor): GreenNode | undefined {
  if (!keywordIs(cursor, 'type')) return undefined;
  return parseBlock(cursor, 'CompositeTypeDeclaration', true, parseModelMember);
}

/** `types` (plural) is the no-name types block; the singular `type` is the composite type above. */
export function parseTypesBlock(cursor: Cursor): GreenNode | undefined {
  if (!keywordIs(cursor, 'types')) return undefined;
  return parseBlock(cursor, 'TypesBlock', false, parseNamedTypeMember);
}

/** `capabilities` takes no name: a name followed by `{` is read and reported, so the body still parses. */
export function parseCapabilitiesBlock(cursor: Cursor): GreenNode | undefined {
  if (!keywordIs(cursor, CAPABILITIES_KEYWORD)) return undefined;
  cursor.startNode('CapabilitiesBlock');
  cursor.bump();
  if (cursor.peekKind() === 'Ident' && cursor.peekKind(1) === 'LBrace') {
    const nameMark = cursor.mark();
    const name = cursor.peekToken().text;
    parseIdentifier(cursor);
    cursor.diagnostic(
      'PSL_INVALID_DECLARATION',
      `A capabilities block has no name; remove "${name}"`,
      nameMark,
    );
  }
  if (cursor.peekKind() === 'LBrace') {
    parseBlockBody(cursor, capabilitiesMemberParser());
  } else {
    cursor.diagnostic(
      'PSL_INVALID_DECLARATION',
      `Expected "{" to open the "${CAPABILITIES_KEYWORD}" block`,
      cursor.markAfterLastToken(),
    );
    cursor.recoverToSyncPoint();
  }
  return cursor.finishNode();
}

/** Every `parseMember` consumes at least one significant token, so the loop always terminates. */
function parseBlockBody(cursor: Cursor, parseMember: MemberParser): void {
  const braceMark = cursor.mark();
  cursor.bump();
  for (;;) {
    const kind = cursor.peekKind();
    if (kind === 'RBrace' || kind === 'Eof') break;
    parseMember(cursor);
  }
  if (cursor.peekKind() === 'RBrace') {
    cursor.bump();
  } else {
    cursor.diagnostic('PSL_UNTERMINATED_BLOCK', 'Unterminated block declaration', braceMark);
  }
}

function parseUnsupportedTopLevel(cursor: Cursor): void {
  const offending = cursor.peekToken().text;
  const message =
    cursor.peekKind(1) === 'LBrace'
      ? `Unsupported top-level block "${offending}"`
      : `Unsupported top-level declaration "${offending}"`;
  cursor.diagnostic('PSL_UNSUPPORTED_TOP_LEVEL_BLOCK', message, cursor.mark());
  cursor.bump();
  cursor.recoverToSyncPoint();
}

/**
 * Matches a leading `@@` block attribute, a no-op otherwise. Single-`@`
 * attributes belong to fields and are parsed inside `parseField`.
 */
export function parseBlockAttribute(cursor: Cursor): GreenNode | undefined {
  if (cursor.peekKind() !== 'DoubleAt') return undefined;
  return parseAttribute(cursor);
}

function parseMixinInclusion(cursor: Cursor, memberCode: PslDiagnosticCode): GreenNode | undefined {
  if (cursor.peekKind() !== 'Plus') return undefined;
  const plusMark = cursor.mark();
  cursor.startNode('MixinInclusion');
  cursor.bump();
  if (cursor.peekKind() === 'Ident' && !cursor.newlineBefore()) {
    parseQualifiedName(cursor);
  } else {
    cursor.diagnostic(memberCode, 'Expected a mixin name after "+"', plusMark);
    cursor.recoverToSyncPoint();
  }
  return cursor.finishNode();
}

function parseModelMember(cursor: Cursor): void {
  const node =
    parseMixinInclusion(cursor, 'PSL_INVALID_MODEL_MEMBER') ??
    parseBlockAttribute(cursor) ??
    parseField(cursor);
  if (!node) {
    invalidMember(
      cursor,
      'PSL_INVALID_MODEL_MEMBER',
      `Invalid model member declaration "${cursor.peekToken().text}"`,
    );
  }
}

function parseNamedTypeMember(cursor: Cursor): void {
  const node = parseNamedType(cursor);
  if (!node) {
    invalidMember(
      cursor,
      'PSL_INVALID_TYPES_MEMBER',
      `Invalid types declaration "${cursor.peekToken().text}"`,
    );
  }
}

/**
 * A generic block reads `key = value` entries and bare keys; in an `enum` block those may carry `@`
 * attributes (`USER @map("user")`). In the `prisma-7` grammar, a `view` body is read like a model
 * body. Each interpreter decides whether it accepts the block and its members.
 */
function genericBlockMemberParser(keyword: string, options: PslParserOptions): MemberParser {
  // biome-ignore lint/plugin/no-family-vocabulary: the parser names the grammar versions it parses
  if (keyword === 'view' && options.grammar === 'prisma-7') return parseModelMember;
  if (keyword === 'enum') return parseEnumMember;
  return parseKeyValueMember;
}

/**
 * A generic-block member is either a `@@`-block attribute or a `key = value`
 * entry. The block-attribute alternative is purely syntactic — it does not judge
 * whether the attribute is valid for the block's kind.
 */
function parseKeyValueMember(cursor: Cursor): void {
  const node =
    parseMixinInclusion(cursor, 'PSL_INVALID_EXTENSION_BLOCK_MEMBER') ??
    parseBlockAttribute(cursor) ??
    parseKeyValue(cursor);
  if (!node) {
    invalidMember(cursor, 'PSL_INVALID_EXTENSION_BLOCK_MEMBER', 'Invalid block entry');
  }
}

function parseEnumMember(cursor: Cursor): void {
  const node =
    parseMixinInclusion(cursor, 'PSL_INVALID_EXTENSION_BLOCK_MEMBER') ??
    parseBlockAttribute(cursor) ??
    parseKeyValue(cursor, { memberAttributes: true });
  if (!node) {
    invalidMember(cursor, 'PSL_INVALID_EXTENSION_BLOCK_MEMBER', 'Invalid block entry');
  }
}

/** Reads a body's members, refusing a key that shares its line with the member before it, so each key stands alone on its line. Inclusions may share a line, as in every block. */
function capabilitiesMemberParser(): MemberParser {
  let afterMember = false;
  return (cursor) => {
    parseCapabilitiesMember(cursor, afterMember && !cursor.newlineBefore());
    afterMember = true;
  };
}

function parseCapabilitiesMember(cursor: Cursor, sharesLine: boolean): void {
  const node =
    parseMixinInclusion(cursor, 'PSL_INVALID_CAPABILITIES_MEMBER') ??
    parseCapabilityKey(cursor, sharesLine);
  if (!node) {
    invalidMember(
      cursor,
      'PSL_INVALID_CAPABILITIES_MEMBER',
      `Invalid capabilities member "${cursor.peekToken().text}"; write a capability key such as "db.returning", or include a mixin with "+Name"`,
    );
  }
}

/**
 * A capability key `prefix.name` on one line. A chain of another length is kept in the node and
 * reported, and so is a value after `=`, which a key never has.
 */
function parseCapabilityKey(cursor: Cursor, sharesLine: boolean): GreenNode | undefined {
  if (cursor.peekKind() !== 'Ident') return undefined;
  const start = cursor.mark();
  const diagnosticsBefore = cursor.diagnostics.length;
  cursor.startNode('CapabilityKey');
  let written = cursor.peekToken().text;
  let names = 1;
  let trailingDot = false;
  parseIdentifier(cursor);
  while (cursor.peekKind() === 'Dot' && !cursor.newlineBefore()) {
    cursor.bump();
    written += '.';
    if (cursor.peekKind() !== 'Ident' || cursor.newlineBefore()) {
      trailingDot = true;
      break;
    }
    written += cursor.peekToken().text;
    names++;
    parseIdentifier(cursor);
  }
  const keyMark = {
    offset: start.offset,
    length: cursor.markAfterLastToken().offset - start.offset,
  };
  if (names !== 2 || trailingDot) {
    cursor.diagnostic(
      'PSL_INVALID_CAPABILITIES_MEMBER',
      `"${written}" is not a capability key; write a prefix and a name joined by a dot, as in "db.returning"`,
      keyMark,
    );
  } else if (sharesLine) {
    cursor.diagnostic(
      'PSL_INVALID_CAPABILITIES_MEMBER',
      `A capability key stands alone on its line; put "${written}" on a line of its own`,
      keyMark,
    );
  }
  if (cursor.peekKind() === 'Equals' && !cursor.newlineBefore()) {
    cursor.diagnostic(
      'PSL_INVALID_CAPABILITIES_MEMBER',
      `Write the capability key alone, as "${written}", with no "=" and value`,
      cursor.mark(),
    );
    cursor.recoverToSyncPoint();
  } else {
    consumeLeftover(
      cursor,
      'PSL_INVALID_CAPABILITIES_MEMBER',
      'the capabilities block',
      diagnosticsBefore,
    );
  }
  return cursor.finishNode();
}

function invalidMember(cursor: Cursor, code: PslDiagnosticCode, message: string): void {
  cursor.diagnostic(code, message, cursor.mark());
  cursor.bump(); // consume the offending token so the member loop makes progress
  cursor.recoverToSyncPoint();
}

export function parseField(cursor: Cursor): GreenNode | undefined {
  if (cursor.peekKind() !== 'Ident') return undefined;
  cursor.startNode('FieldDeclaration');
  const nameMark = cursor.mark();
  const nameText = cursor.peekToken().text;
  parseIdentifier(cursor);
  if (cursor.peekKind() !== 'Ident') {
    cursor.diagnostic(
      'PSL_INVALID_MODEL_MEMBER',
      `Expected a type after field "${nameText}"`,
      nameMark,
    );
  }
  parseTypeAnnotation(cursor, 'PSL_INVALID_MODEL_MEMBER');
  while (cursor.peekKind() === 'At') {
    parseAttribute(cursor);
  }
  return cursor.finishNode();
}

export function parseNamedType(cursor: Cursor): GreenNode | undefined {
  if (cursor.peekKind() !== 'Ident') return undefined;
  cursor.startNode('NamedTypeDeclaration');
  const nameMark = cursor.mark();
  const nameText = cursor.peekToken().text;
  parseIdentifier(cursor);
  if (cursor.peekKind() === 'Equals') {
    cursor.bump();
  } else {
    cursor.diagnostic('PSL_INVALID_TYPES_MEMBER', `Expected "=" after "${nameText}"`, nameMark);
  }
  parseTypeAnnotation(cursor, 'PSL_INVALID_TYPES_MEMBER');
  while (cursor.peekKind() === 'At') {
    parseAttribute(cursor);
  }
  return cursor.finishNode();
}

/**
 * A generic-block entry is either `key = value` or a bare `key` (committing a
 * `KeyValuePair` carrying only the key). With `memberAttributes` (enum blocks) any number of `@`
 * attributes may follow, as in `USER @map("user")`. A `key =` with no following expression is
 * flagged.
 */
export function parseKeyValue(
  cursor: Cursor,
  options: { readonly memberAttributes: boolean } = { memberAttributes: false },
): GreenNode | undefined {
  if (cursor.peekKind() !== 'Ident') return undefined;
  cursor.startNode('KeyValuePair');
  parseIdentifier(cursor);
  if (cursor.peekKind() === 'Equals') {
    cursor.bump();
    const diagnosticsBefore = cursor.diagnostics.length;
    const value = parseExpression(cursor);
    if (!value) {
      cursor.diagnostic(
        'PSL_INVALID_EXTENSION_BLOCK_MEMBER',
        'Expected a value after "="',
        cursor.mark(),
      );
    }
    if (!value || isUnclosed(value)) {
      consumeLeftover(
        cursor,
        'PSL_INVALID_EXTENSION_BLOCK_MEMBER',
        'the entry value',
        diagnosticsBefore,
      );
    }
  }
  while (options.memberAttributes && cursor.peekKind() === 'At') {
    parseAttribute(cursor);
  }
  return cursor.finishNode();
}
