import type { AstNode, BracedBlock, HasDocComment } from '../ast-helpers';
import { filterChildren, findChildToken, findFirstChild, readDocComment } from '../ast-helpers';
import { skipTriviaToken } from '../navigation';
import { SyntaxNode, type SyntaxToken } from '../red';
import { FieldAttributeAst, ModelAttributeAst } from './attributes';
import type { ExpressionAst } from './expressions';
import { castExpression } from './expressions';
import { IdentifierAst } from './identifier';
import { QualifiedNameAst } from './qualified-name';
import { TypeAnnotationAst } from './type-annotation';

/**
 * What may appear inside a `namespace` block: models, composite types,
 * extension (block) declarations, and mixin declarations. `types {}` blocks
 * and nested `namespace` blocks are document-only, so they are not namespace
 * members.
 */
export type NamespaceMemberAst =
  | ModelDeclarationAst
  | CompositeTypeDeclarationAst
  | GenericBlockDeclarationAst
  | MixinDeclarationAst;

export type DeclarationAst = NamespaceMemberAst | TypesBlockAst | NamespaceDeclarationAst;
export type AttributeAst = FieldAttributeAst | ModelAttributeAst;
export type BlockMemberAst = FieldDeclarationAst | ModelAttributeAst | MixinInclusionAst;
export type GenericBlockMemberAst = KeyValuePairAst | ModelAttributeAst | MixinInclusionAst;
export type CapabilitiesMemberAst = CapabilityKeyAst | MixinInclusionAst;

function castNamespaceMember(node: SyntaxNode): NamespaceMemberAst | undefined {
  return (
    ModelDeclarationAst.cast(node) ??
    CompositeTypeDeclarationAst.cast(node) ??
    GenericBlockDeclarationAst.cast(node) ??
    MixinDeclarationAst.cast(node)
  );
}

export class DocumentAst implements AstNode {
  readonly syntax: SyntaxNode;

  constructor(syntax: SyntaxNode) {
    this.syntax = syntax;
  }

  *declarations(): Iterable<DeclarationAst> {
    yield* filterChildren(
      this.syntax,
      (node) =>
        castNamespaceMember(node) ?? TypesBlockAst.cast(node) ?? NamespaceDeclarationAst.cast(node),
    );
  }

  static cast(node: SyntaxNode): DocumentAst | undefined {
    return node.kind === 'Document' ? new DocumentAst(node) : undefined;
  }
}

export class ModelDeclarationAst implements BracedBlock, HasDocComment {
  readonly syntax: SyntaxNode;

  constructor(syntax: SyntaxNode) {
    this.syntax = syntax;
  }

  keyword(): SyntaxToken | undefined {
    return findChildToken(this.syntax, 'Ident');
  }

  name(): IdentifierAst | undefined {
    return findFirstChild(this.syntax, IdentifierAst.cast);
  }

  lbrace(): SyntaxToken | undefined {
    return findChildToken(this.syntax, 'LBrace');
  }

  rbrace(): SyntaxToken | undefined {
    return findChildToken(this.syntax, 'RBrace');
  }

  *fields(): Iterable<FieldDeclarationAst> {
    yield* filterChildren(this.syntax, FieldDeclarationAst.cast);
  }

  *attributes(): Iterable<ModelAttributeAst> {
    yield* filterChildren(this.syntax, ModelAttributeAst.cast);
  }

  *inclusions(): Iterable<MixinInclusionAst> {
    yield* filterChildren(this.syntax, MixinInclusionAst.cast);
  }

  *members(): Iterable<BlockMemberAst> {
    yield* filterChildren(
      this.syntax,
      (node) =>
        FieldDeclarationAst.cast(node) ??
        ModelAttributeAst.cast(node) ??
        MixinInclusionAst.cast(node),
    );
  }

  docComment(): string | undefined {
    return readDocComment(this.syntax);
  }

  static cast(node: SyntaxNode): ModelDeclarationAst | undefined {
    return node.kind === 'ModelDeclaration' ? new ModelDeclarationAst(node) : undefined;
  }
}

export class CompositeTypeDeclarationAst implements BracedBlock, HasDocComment {
  readonly syntax: SyntaxNode;

  constructor(syntax: SyntaxNode) {
    this.syntax = syntax;
  }

  keyword(): SyntaxToken | undefined {
    return findChildToken(this.syntax, 'Ident');
  }

  name(): IdentifierAst | undefined {
    return findFirstChild(this.syntax, IdentifierAst.cast);
  }

  lbrace(): SyntaxToken | undefined {
    return findChildToken(this.syntax, 'LBrace');
  }

  rbrace(): SyntaxToken | undefined {
    return findChildToken(this.syntax, 'RBrace');
  }

  *fields(): Iterable<FieldDeclarationAst> {
    yield* filterChildren(this.syntax, FieldDeclarationAst.cast);
  }

  *attributes(): Iterable<ModelAttributeAst> {
    yield* filterChildren(this.syntax, ModelAttributeAst.cast);
  }

  *inclusions(): Iterable<MixinInclusionAst> {
    yield* filterChildren(this.syntax, MixinInclusionAst.cast);
  }

  *members(): Iterable<BlockMemberAst> {
    yield* filterChildren(
      this.syntax,
      (node) =>
        FieldDeclarationAst.cast(node) ??
        ModelAttributeAst.cast(node) ??
        MixinInclusionAst.cast(node),
    );
  }

  docComment(): string | undefined {
    return readDocComment(this.syntax);
  }

  static cast(node: SyntaxNode): CompositeTypeDeclarationAst | undefined {
    return node.kind === 'CompositeTypeDeclaration'
      ? new CompositeTypeDeclarationAst(node)
      : undefined;
  }
}

export class NamespaceDeclarationAst implements BracedBlock {
  readonly syntax: SyntaxNode;

  constructor(syntax: SyntaxNode) {
    this.syntax = syntax;
  }

  keyword(): SyntaxToken | undefined {
    return findChildToken(this.syntax, 'Ident');
  }

  name(): IdentifierAst | undefined {
    return findFirstChild(this.syntax, IdentifierAst.cast);
  }

  lbrace(): SyntaxToken | undefined {
    return findChildToken(this.syntax, 'LBrace');
  }

  rbrace(): SyntaxToken | undefined {
    return findChildToken(this.syntax, 'RBrace');
  }

  *declarations(): Iterable<NamespaceMemberAst> {
    yield* filterChildren(this.syntax, castNamespaceMember);
  }

  static cast(node: SyntaxNode): NamespaceDeclarationAst | undefined {
    return node.kind === 'Namespace' ? new NamespaceDeclarationAst(node) : undefined;
  }
}

export class TypesBlockAst implements BracedBlock {
  readonly syntax: SyntaxNode;

  constructor(syntax: SyntaxNode) {
    this.syntax = syntax;
  }

  keyword(): SyntaxToken | undefined {
    return findChildToken(this.syntax, 'Ident');
  }

  lbrace(): SyntaxToken | undefined {
    return findChildToken(this.syntax, 'LBrace');
  }

  rbrace(): SyntaxToken | undefined {
    return findChildToken(this.syntax, 'RBrace');
  }

  *declarations(): Iterable<NamedTypeDeclarationAst> {
    yield* filterChildren(this.syntax, NamedTypeDeclarationAst.cast);
  }

  static cast(node: SyntaxNode): TypesBlockAst | undefined {
    return node.kind === 'TypesBlock' ? new TypesBlockAst(node) : undefined;
  }
}

/** The contract's `capabilities { … }` block. It has no name; `name()` is a name written in error, which the parser reports. */
export class CapabilitiesBlockAst implements BracedBlock {
  readonly syntax: SyntaxNode;

  constructor(syntax: SyntaxNode) {
    this.syntax = syntax;
  }

  keyword(): SyntaxToken | undefined {
    return findChildToken(this.syntax, 'Ident');
  }

  name(): IdentifierAst | undefined {
    return findFirstChild(this.syntax, IdentifierAst.cast);
  }

  lbrace(): SyntaxToken | undefined {
    return findChildToken(this.syntax, 'LBrace');
  }

  rbrace(): SyntaxToken | undefined {
    return findChildToken(this.syntax, 'RBrace');
  }

  *keys(): Iterable<CapabilityKeyAst> {
    yield* filterChildren(this.syntax, CapabilityKeyAst.cast);
  }

  *inclusions(): Iterable<MixinInclusionAst> {
    yield* filterChildren(this.syntax, MixinInclusionAst.cast);
  }

  *members(): Iterable<CapabilitiesMemberAst> {
    yield* filterChildren(
      this.syntax,
      (node) => CapabilityKeyAst.cast(node) ?? MixinInclusionAst.cast(node),
    );
  }

  static cast(node: SyntaxNode): CapabilitiesBlockAst | undefined {
    return node.kind === 'CapabilitiesBlock' ? new CapabilitiesBlockAst(node) : undefined;
  }
}

/** A capability key, `prefix.name`. It is never resolved as a reference. */
export class CapabilityKeyAst implements AstNode {
  readonly syntax: SyntaxNode;

  constructor(syntax: SyntaxNode) {
    this.syntax = syntax;
  }

  prefix(): IdentifierAst | undefined {
    return findFirstChild(this.syntax, IdentifierAst.cast);
  }

  name(): IdentifierAst | undefined {
    const [, name] = filterChildren(this.syntax, IdentifierAst.cast);
    return name;
  }

  /** The key as `prefix.name`, or `undefined` when it is not exactly two names joined by one dot. */
  key(): string | undefined {
    const parts: string[] = [];
    for (const child of this.syntax.children()) {
      if (child instanceof SyntaxNode) {
        const name = IdentifierAst.cast(child)?.name();
        if (name === undefined) return undefined;
        parts.push(name);
      } else if (child.kind === 'Dot') {
        parts.push('.');
      }
    }
    return parts.length === 3 && parts[1] === '.' && parts[2] !== '.' ? parts.join('') : undefined;
  }

  static cast(node: SyntaxNode): CapabilityKeyAst | undefined {
    return node.kind === 'CapabilityKey' ? new CapabilityKeyAst(node) : undefined;
  }
}

/** The `capabilities` blocks written at the top level of `document`, kept out of `declarations()`. */
export function* capabilitiesBlocksOf(document: DocumentAst): Iterable<CapabilitiesBlockAst> {
  yield* filterChildren(document.syntax, CapabilitiesBlockAst.cast);
}

/** The capability keys written in a `capabilities` mixin, which `members()` leaves out. */
export function* capabilityKeysOf(mixin: MixinDeclarationAst): Iterable<CapabilityKeyAst> {
  yield* filterChildren(mixin.syntax, CapabilityKeyAst.cast);
}

export class GenericBlockDeclarationAst implements BracedBlock, HasDocComment {
  readonly syntax: SyntaxNode;

  constructor(syntax: SyntaxNode) {
    this.syntax = syntax;
  }

  keyword(): SyntaxToken | undefined {
    return findChildToken(this.syntax, 'Ident');
  }

  name(): IdentifierAst | undefined {
    return findFirstChild(this.syntax, IdentifierAst.cast);
  }

  lbrace(): SyntaxToken | undefined {
    return findChildToken(this.syntax, 'LBrace');
  }

  rbrace(): SyntaxToken | undefined {
    return findChildToken(this.syntax, 'RBrace');
  }

  *entries(): Iterable<KeyValuePairAst> {
    yield* filterChildren(this.syntax, KeyValuePairAst.cast);
  }

  /** Field lines of a `view` body. Empty for every other generic block. */
  *fields(): Iterable<FieldDeclarationAst> {
    yield* filterChildren(this.syntax, FieldDeclarationAst.cast);
  }

  *attributes(): Iterable<ModelAttributeAst> {
    yield* filterChildren(this.syntax, ModelAttributeAst.cast);
  }

  *inclusions(): Iterable<MixinInclusionAst> {
    yield* filterChildren(this.syntax, MixinInclusionAst.cast);
  }

  *members(): Iterable<GenericBlockMemberAst> {
    yield* filterChildren(
      this.syntax,
      (node) =>
        KeyValuePairAst.cast(node) ?? ModelAttributeAst.cast(node) ?? MixinInclusionAst.cast(node),
    );
  }

  docComment(): string | undefined {
    return readDocComment(this.syntax);
  }

  static cast(node: SyntaxNode): GenericBlockDeclarationAst | undefined {
    return node.kind === 'GenericBlockDeclaration'
      ? new GenericBlockDeclarationAst(node)
      : undefined;
  }
}

export class MixinDeclarationAst implements BracedBlock, HasDocComment {
  readonly syntax: SyntaxNode;

  constructor(syntax: SyntaxNode) {
    this.syntax = syntax;
  }

  keyword(): SyntaxToken | undefined {
    return findChildToken(this.syntax, 'Ident');
  }

  mixinKeyword(): SyntaxToken | undefined {
    const next = this.keyword()?.nextToken;
    const token = next === undefined ? undefined : skipTriviaToken(next, 'next');
    return token?.kind === 'Ident' && token.parent === this.syntax ? token : undefined;
  }

  name(): IdentifierAst | undefined {
    return findFirstChild(this.syntax, IdentifierAst.cast);
  }

  lbrace(): SyntaxToken | undefined {
    return findChildToken(this.syntax, 'LBrace');
  }

  rbrace(): SyntaxToken | undefined {
    return findChildToken(this.syntax, 'RBrace');
  }

  *fields(): Iterable<FieldDeclarationAst> {
    yield* filterChildren(this.syntax, FieldDeclarationAst.cast);
  }

  *entries(): Iterable<KeyValuePairAst> {
    yield* filterChildren(this.syntax, KeyValuePairAst.cast);
  }

  *attributes(): Iterable<ModelAttributeAst> {
    yield* filterChildren(this.syntax, ModelAttributeAst.cast);
  }

  /** A mixin cannot include a mixin, but the parser still reads an inclusion written in a mixin body, so that it can be reported as an error at that inclusion. */
  *inclusions(): Iterable<MixinInclusionAst> {
    yield* filterChildren(this.syntax, MixinInclusionAst.cast);
  }

  /** A `capabilities` mixin's keys are not members here; read them with `capabilityKeysOf`. */
  *members(): Iterable<BlockMemberAst | GenericBlockMemberAst> {
    yield* filterChildren(
      this.syntax,
      (node) =>
        FieldDeclarationAst.cast(node) ??
        KeyValuePairAst.cast(node) ??
        ModelAttributeAst.cast(node) ??
        MixinInclusionAst.cast(node),
    );
  }

  docComment(): string | undefined {
    return readDocComment(this.syntax);
  }

  static cast(node: SyntaxNode): MixinDeclarationAst | undefined {
    return node.kind === 'MixinDeclaration' ? new MixinDeclarationAst(node) : undefined;
  }
}

export class MixinInclusionAst implements AstNode {
  readonly syntax: SyntaxNode;

  constructor(syntax: SyntaxNode) {
    this.syntax = syntax;
  }

  plus(): SyntaxToken | undefined {
    return findChildToken(this.syntax, 'Plus');
  }

  name(): QualifiedNameAst | undefined {
    return findFirstChild(this.syntax, QualifiedNameAst.cast);
  }

  static cast(node: SyntaxNode): MixinInclusionAst | undefined {
    return node.kind === 'MixinInclusion' ? new MixinInclusionAst(node) : undefined;
  }
}

export class KeyValuePairAst implements AstNode {
  readonly syntax: SyntaxNode;

  constructor(syntax: SyntaxNode) {
    this.syntax = syntax;
  }

  key(): IdentifierAst | undefined {
    return findFirstChild(this.syntax, IdentifierAst.cast);
  }

  equals(): SyntaxToken | undefined {
    return findChildToken(this.syntax, 'Equals');
  }

  value(): ExpressionAst | undefined {
    let pastEquals = false;
    for (const child of this.syntax.children()) {
      if (!(child instanceof SyntaxNode)) {
        if (child.kind === 'Equals') pastEquals = true;
        continue;
      }
      if (pastEquals) {
        const expr = castExpression(child);
        if (expr) return expr;
      }
    }
    return undefined;
  }

  /** `@` attributes after the key or value, as in `USER @map("user")`. */
  *attributes(): Iterable<FieldAttributeAst> {
    yield* filterChildren(this.syntax, FieldAttributeAst.cast);
  }

  static cast(node: SyntaxNode): KeyValuePairAst | undefined {
    return node.kind === 'KeyValuePair' ? new KeyValuePairAst(node) : undefined;
  }
}

export class FieldDeclarationAst implements AstNode, HasDocComment {
  readonly syntax: SyntaxNode;

  constructor(syntax: SyntaxNode) {
    this.syntax = syntax;
  }

  name(): IdentifierAst | undefined {
    return findFirstChild(this.syntax, IdentifierAst.cast);
  }

  typeAnnotation(): TypeAnnotationAst | undefined {
    return findFirstChild(this.syntax, TypeAnnotationAst.cast);
  }

  *attributes(): Iterable<FieldAttributeAst> {
    yield* filterChildren(this.syntax, FieldAttributeAst.cast);
  }

  docComment(): string | undefined {
    return readDocComment(this.syntax);
  }

  static cast(node: SyntaxNode): FieldDeclarationAst | undefined {
    return node.kind === 'FieldDeclaration' ? new FieldDeclarationAst(node) : undefined;
  }
}

export class NamedTypeDeclarationAst implements AstNode, HasDocComment {
  readonly syntax: SyntaxNode;

  constructor(syntax: SyntaxNode) {
    this.syntax = syntax;
  }

  name(): IdentifierAst | undefined {
    return findFirstChild(this.syntax, IdentifierAst.cast);
  }

  equals(): SyntaxToken | undefined {
    return findChildToken(this.syntax, 'Equals');
  }

  typeAnnotation(): TypeAnnotationAst | undefined {
    return findFirstChild(this.syntax, TypeAnnotationAst.cast);
  }

  *attributes(): Iterable<FieldAttributeAst> {
    yield* filterChildren(this.syntax, FieldAttributeAst.cast);
  }

  docComment(): string | undefined {
    return readDocComment(this.syntax);
  }

  static cast(node: SyntaxNode): NamedTypeDeclarationAst | undefined {
    return node.kind === 'NamedTypeDeclaration' ? new NamedTypeDeclarationAst(node) : undefined;
  }
}
