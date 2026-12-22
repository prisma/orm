import type { NonExhaustive } from '@internal/utils/types';

export type SyntaxKind = NonExhaustive<
  | 'Document'
  | 'ModelDeclaration'
  | 'CompositeTypeDeclaration'
  | 'Namespace'
  | 'TypesBlock'
  // The no-name `capabilities { … }` block, whose members are capability keys and inclusions.
  | 'CapabilitiesBlock'
  // A capability key `prefix.name`, e.g. `db.returning`; never a reference.
  | 'CapabilityKey'
  // The generic/extension block node: the `kw [name] { key = value }` form,
  // distinct from the reserved `model`/`namespace`/`type`/`types` declarations.
  | 'GenericBlockDeclaration'
  | 'MixinDeclaration'
  | 'MixinInclusion'
  | 'FieldDeclaration'
  | 'NamedTypeDeclaration'
  | 'KeyValuePair'
  | 'FieldAttribute'
  | 'ModelAttribute'
  | 'AttributeArgList'
  | 'AttributeArg'
  | 'TypeAnnotation'
  | 'Identifier'
  // A namespace-qualified name `[space ':']? Ident ('.' Ident)*`.
  | 'QualifiedName'
  | 'FunctionCall'
  // A member path `Ident ('.' Ident)+` in expression position, e.g. `address.city`.
  | 'PathExpr'
  | 'ArrayLiteral'
  | 'StringLiteralExpr'
  // `` tag`body` ``, `tag"body"`, or `tag'body'`: a QualifiedName, then a StringLiteralExpr.
  | 'TaggedLiteral'
  | 'NumberLiteralExpr'
  | 'BooleanLiteralExpr'
  | 'ObjectLiteralExpr'
  | 'ObjectField'
>;
