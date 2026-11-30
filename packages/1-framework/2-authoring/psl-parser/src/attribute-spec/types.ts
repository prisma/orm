import type { JsonValue } from '@internal/contract/types';
import type { TaggedLiteralCanonicalization } from '@internal/framework-components/authoring';
import type { DataTypeId, DataTypeValue } from '@internal/framework-components/codec';
import type {
  SignatureArgumentOutput,
  SignatureOptionalArgument,
} from '@internal/framework-components/components';
import type { PslSpan } from '@internal/framework-components/psl-ast';
import type { Result } from '@internal/utils/result';
import type { Simplify, UnionToIntersection } from '@internal/utils/types';
import type { Binder } from '../binder';
import type { PslDiagnostic } from '../diagnostic';
import type {
  EntityDeclaration,
  EntitySelector,
  ResolvedEntityReference,
} from '../entity-reference';
import type { PslSources } from '../source-file';
import type { BlockSymbol, FieldSymbol, ModelSymbol, SymbolTable } from '../symbol-table';
import type { ExpressionAst } from '../syntax/ast/expressions';
import type { AstNode } from '../syntax/ast-helpers';

export type AttributeLevel = 'field' | 'model' | 'block';

export interface AttributeCtx {
  readonly sources: PslSources;
  readonly symbols: SymbolTable;
  readonly binder: Binder;
}

export interface ModelAttributeCtx extends AttributeCtx {
  readonly selfModel: ModelSymbol;
}

export interface BlockAttributeCtx extends AttributeCtx {
  readonly selfBlock: BlockSymbol;
}

export interface FieldAttributeCtx extends ModelAttributeCtx {
  readonly field: FieldSymbol;
}

export type ArgTypeKind =
  | 'bool'
  | 'dataTypeValue'
  | 'entityRef'
  | 'fieldRef'
  | 'funcCall'
  | 'identifier'
  | 'int'
  | 'json'
  | 'null'
  | 'list'
  | 'num'
  | 'oneOf'
  | 'record'
  | 'referencedFieldRef'
  | 'rejecting'
  | 'str'
  | 'taggedLiteral'
  | (string & {});

export type ArgTypeContext = 'attribute' | 'field' | 'model';

export interface ArgTypeOutput<T, Ctx extends AttributeCtx> extends SignatureArgumentOutput<T> {
  readonly label: string;
  /** True when the argument has this type's shape, so that its diagnostics are about the argument. `oneOf` returns the result of the one alternative that claims the argument. */
  readonly claims?: (arg: ExpressionAst) => boolean;
  readonly parse: (arg: ExpressionAst, ctx: Ctx) => Result<T, readonly PslDiagnostic[]>;
}

export interface BoolArgType<Ctx extends AttributeCtx = AttributeCtx>
  extends ArgTypeOutput<boolean, Ctx> {
  readonly kind: 'bool';
}

export interface EntityRefArgType<
  D extends EntityDeclaration = EntityDeclaration,
  Ctx extends AttributeCtx = AttributeCtx,
> extends ArgTypeOutput<ResolvedEntityReference<D>, Ctx> {
  readonly kind: 'entityRef';
  readonly expected: EntitySelector;
}

export interface FieldRefArgType<Ctx extends ModelAttributeCtx = ModelAttributeCtx>
  extends ArgTypeOutput<string, Ctx> {
  readonly kind: 'fieldRef';
}

export interface ReferencedFieldRefArgType<Ctx extends FieldAttributeCtx = FieldAttributeCtx>
  extends ArgTypeOutput<string, Ctx> {
  readonly kind: 'referencedFieldRef';
}

export interface FuncCallSig<Ctx extends AttributeCtx = AttributeCtx> {
  readonly documentation: string;
  readonly positional?: readonly PositionalParam<unknown, Ctx>[];
  readonly named?: Readonly<Record<string, Param<unknown, Ctx>>>;
}

export interface TypedFuncCall {
  readonly fn: string;
  readonly span: PslSpan;
  readonly args: Readonly<Record<string, unknown>>;
}

export interface FuncCallArgType<
  Name extends string = string,
  Ctx extends AttributeCtx = AttributeCtx,
  Signature extends FuncCallSig<never> = FuncCallSig<Ctx>,
> extends ArgTypeOutput<TypedFuncCall, Ctx> {
  readonly kind: 'funcCall';
  readonly name: Name;
  readonly signature: Signature;
  readonly claims: (arg: ExpressionAst) => boolean;
}

export interface FixedIdentifierArgType<
  Name extends string = string,
  Ctx extends AttributeCtx = AttributeCtx,
> extends ArgTypeOutput<Name, Ctx> {
  readonly kind: 'identifier';
  readonly name: Name;
  readonly documentation: string;
}

export interface UnrestrictedIdentifierArgType<Ctx extends AttributeCtx = AttributeCtx>
  extends ArgTypeOutput<string, Ctx> {
  readonly kind: 'identifier';
  readonly name: undefined;
}

export type IdentifierArgType<
  Name extends string = string,
  Ctx extends AttributeCtx = AttributeCtx,
> = FixedIdentifierArgType<Name, Ctx> | UnrestrictedIdentifierArgType<Ctx>;

export interface IntArgType<Ctx extends AttributeCtx = AttributeCtx>
  extends ArgTypeOutput<number, Ctx> {
  readonly kind: 'int';
  readonly min?: number;
  readonly max?: number;
}

export interface JsonArgType<Ctx extends AttributeCtx = AttributeCtx>
  extends ArgTypeOutput<Record<string, unknown>, Ctx> {
  readonly kind: 'json';
}

export interface JsonValueArgType<Ctx extends AttributeCtx = AttributeCtx>
  extends ArgTypeOutput<JsonValue, Ctx> {
  readonly kind: 'oneOf';
  readonly labelIsUnion: false;
  readonly alternatives: readonly [
    UnrestrictedStrArgType<Ctx>,
    UnrestrictedNumArgType<Ctx>,
    BoolArgType<Ctx>,
    NullArgType<Ctx>,
    ListArgType<JsonValue, Ctx>,
    RecordArgType<JsonValue, Ctx>,
  ];
}

export interface NullArgType<Ctx extends AttributeCtx = AttributeCtx>
  extends ArgTypeOutput<null, Ctx> {
  readonly kind: 'null';
}

export interface ListArgType<T = unknown, Ctx extends AttributeCtx = AttributeCtx>
  extends ArgTypeOutput<T[], Ctx> {
  readonly kind: 'list';
  readonly of: ArgType<T, Ctx>;
  readonly allowEmpty: boolean;
  readonly unique: boolean;
}

export interface UnrestrictedNumArgType<Ctx extends AttributeCtx = AttributeCtx>
  extends ArgTypeOutput<number, Ctx> {
  readonly kind: 'num';
  readonly value: undefined;
}

export interface FixedNumArgType<T extends number = number, Ctx extends AttributeCtx = AttributeCtx>
  extends ArgTypeOutput<T, Ctx> {
  readonly kind: 'num';
  readonly value: T;
}

export interface NumLiteral {
  readonly text: string;
}

export interface NumLiteralArgType<Ctx extends AttributeCtx = AttributeCtx>
  extends ArgTypeOutput<NumLiteral, Ctx> {
  readonly kind: 'num';
  readonly value: undefined;
}

export type NumArgType<
  T extends number = number,
  Ctx extends AttributeCtx = AttributeCtx,
> = number extends T ? UnrestrictedNumArgType<Ctx> : FixedNumArgType<T, Ctx>;

export interface OneOfArgType<
  Alts extends readonly [AnyArgType, ...AnyArgType[]],
  Ctx extends AttributeCtx = ContextForRequirement<RequiredContextFor<CtxOf<Alts[number]>>>,
> extends ArgTypeOutput<OutOf<Alts[number]>, Ctx>,
    OneOfMetadata {
  readonly alternatives: Alts;
}

interface OneOfMetadata {
  readonly kind: 'oneOf';
  /** Whether the label reads as a union: several labels joined by ` | `. False for a union that names itself, as `JSON value` does. */
  readonly labelIsUnion: boolean;
  readonly alternatives: readonly [AnyArgType, ...AnyArgType[]];
}

export interface RecordArgType<T = unknown, Ctx extends AttributeCtx = AttributeCtx>
  extends ArgTypeOutput<Record<string, T>, Ctx> {
  readonly kind: 'record';
  readonly of: ArgType<T, Ctx>;
}

export interface RejectingArgType<T = never, Ctx extends AttributeCtx = AttributeCtx>
  extends ArgTypeOutput<T, Ctx> {
  readonly kind: 'rejecting';
  readonly message: string;
}

export interface UnrestrictedStrArgType<Ctx extends AttributeCtx = AttributeCtx>
  extends ArgTypeOutput<string, Ctx> {
  readonly kind: 'str';
  readonly value: undefined;
}

export interface FixedStrArgType<T extends string = string, Ctx extends AttributeCtx = AttributeCtx>
  extends ArgTypeOutput<T, Ctx> {
  readonly kind: 'str';
  readonly value: T;
}

export type StrArgType<
  T extends string = string,
  Ctx extends AttributeCtx = AttributeCtx,
> = string extends T ? UnrestrictedStrArgType<Ctx> : FixedStrArgType<T, Ctx>;

/**
 * A tagged literal argument as parsed: its tag, the canonicalization of its string literal, and its
 * span. Neither the tag nor the canonicalization has been checked; the consumer checks both.
 */
export interface ParsedTaggedLiteral {
  readonly tag: string;
  readonly canonicalization: TaggedLiteralCanonicalization;
  readonly span: PslSpan;
}

export interface TaggedLiteralArgType<Ctx extends AttributeCtx = AttributeCtx>
  extends ArgTypeOutput<ParsedTaggedLiteral, Ctx> {
  readonly kind: 'taggedLiteral';
  readonly tags: readonly string[];
  readonly documentation: string;
}

/** A value of a data type parsed from an argument, with the argument's span. */
export interface ParsedTypedValue {
  readonly value: DataTypeValue;
  readonly span: PslSpan;
}

export interface DataTypeValueArgType<Ctx extends AttributeCtx = AttributeCtx>
  extends ArgTypeOutput<ParsedTypedValue, Ctx> {
  readonly kind: 'dataTypeValue';
  readonly dataType: DataTypeId;
  /** The tags a position of this type admits, for completion. */
  readonly tags: readonly string[];
  /** The documentation of this type's authoring entry, or '' when it has none. */
  readonly documentation: string;
  /** Written values offered for completion besides the tags, such as the versions a function takes. */
  readonly suggestions: readonly string[];
  /** Whether the label reads as a union: several suggestions joined by ` | `. */
  readonly labelIsUnion: boolean;
}

type ArgTypeMetadata<Type> = Type extends object
  ? Omit<Type, keyof ArgTypeOutput<unknown, never>>
  : never;

export type ArgType<T, Ctx extends AttributeCtx> = ArgTypeOutput<T, Ctx> &
  ArgTypeMetadata<ArgTypeVariant<Ctx>>;

export type AnyArgType =
  | ArgType<unknown, AttributeCtx>
  | ArgType<unknown, ModelAttributeCtx>
  | ArgType<unknown, FieldAttributeCtx>;

export type CtxOf<P> = P extends ArgTypeOutput<unknown, infer Ctx> ? Ctx : never;

export type RequiredContextFor<Ctx extends AttributeCtx> = [
  Extract<Ctx, FieldAttributeCtx>,
] extends [never]
  ? [Extract<Ctx, ModelAttributeCtx>] extends [never]
    ? 'attribute'
    : 'model'
  : 'field';

export type ContextForRequirement<Req extends ArgTypeContext> = Req extends 'field'
  ? FieldAttributeCtx
  : Req extends 'model'
    ? ModelAttributeCtx
    : AttributeCtx;

export type InspectableArgType<Ctx extends AttributeCtx> = ArgType<unknown, Ctx>;

type ArgTypeVariant<Ctx extends AttributeCtx> =
  | BoolArgType<Ctx>
  | DataTypeValueArgType<Ctx>
  | EntityRefArgType<EntityDeclaration, Ctx>
  | FieldRefArgType<ModelAttributeCtx & Ctx>
  | FuncCallArgType<string, Ctx>
  | IdentifierArgType<string, Ctx>
  | IntArgType<Ctx>
  | JsonArgType<Ctx>
  | NullArgType<Ctx>
  | ListArgType<unknown, Ctx>
  | FixedNumArgType<number, Ctx>
  | UnrestrictedNumArgType<Ctx>
  | NumLiteralArgType<Ctx>
  | OneOfMetadata
  | RecordArgType<unknown, Ctx>
  | ReferencedFieldRefArgType<FieldAttributeCtx & Ctx>
  | RejectingArgType<never, Ctx>
  | FixedStrArgType<string, Ctx>
  | UnrestrictedStrArgType<Ctx>
  | TaggedLiteralArgType<Ctx>
  | { readonly kind: '%future added value' };

export type OptionalArgType<
  T,
  Ctx extends AttributeCtx,
  Type extends object = ArgType<T, Ctx>,
  HasDefault extends boolean = boolean,
> = Type & OptionalArgumentMarks<T, HasDefault>;

/** What `optional(...)` adds to an argument type: the shared optional mark `gen` reads, and its default. */
export interface OptionalArgumentMarks<T, HasDefault extends boolean>
  extends SignatureOptionalArgument {
  readonly hasDefault: HasDefault;
  readonly defaultValue?: T | undefined;
}

export interface Param<T, Ctx extends AttributeCtx> {
  readonly type: ArgType<T, Ctx>;
  readonly documentation: string;
}

export interface PositionalParam<T, Ctx extends AttributeCtx> extends Param<T, Ctx> {
  readonly key: string;
}

export interface AttributeSpec<Out, Ctx extends AttributeCtx> {
  readonly documentation: string;
  readonly level: AttributeLevel;
  readonly name: string;
  readonly positional: readonly PositionalParam<unknown, Ctx>[];
  readonly named: Readonly<Record<string, Param<unknown, Ctx>>>;
  /**
   * Cross-argument validation after all arguments parse. `attributeNode` is
   * the attribute's own AST node so refines can span-anchor their
   * diagnostics at the attribute rather than the enclosing model.
   */
  readonly refine?: (parsed: Out, ctx: Ctx, attributeNode: AstNode) => readonly PslDiagnostic[];
}

export type OutOf<P> = P extends SignatureArgumentOutput<infer T> ? T : never;

type OptionalMarker = SignatureOptionalArgument;

export type NamedOut<N extends Record<string, Param<unknown, never>>> = Simplify<
  { [K in keyof N as N[K]['type'] extends OptionalMarker ? never : K]: OutOf<N[K]['type']> } & {
    [K in keyof N as N[K]['type'] extends OptionalMarker ? K : never]?: OutOf<N[K]['type']>;
  }
>;

type PosEntryObject<E extends PositionalParam<unknown, never>> = E['type'] extends OptionalMarker
  ? { [K in E['key']]?: OutOf<E['type']> }
  : { [K in E['key']]: OutOf<E['type']> };

export type PosOut<Pos extends readonly PositionalParam<unknown, never>[]> = Simplify<
  UnionToIntersection<{ [I in keyof Pos]: PosEntryObject<Pos[I]> }[number]>
>;

export type AttributeOut<
  Pos extends readonly PositionalParam<unknown, never>[],
  Named extends Record<string, Param<unknown, never>>,
> = Simplify<PosOut<Pos> & NamedOut<Named>>;

// `S` is unconstrained on purpose: `refine` makes `Out` contravariant, so a bound like `S extends AttributeSpec<unknown>` would reject every spec that uses `refine`.
export type InferAttr<S> = S extends AttributeSpec<infer Out, never> ? Out : never;
