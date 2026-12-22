import type { QueryOperationTypesFunction } from '@internal/sql-contract/types';
import type {
  CodecExpression,
  CodecIdsWithTrait,
  Expression,
  TraitExpression,
} from '@internal/sql-relational-core/expression';
import type { NumericOperationEntry } from '@internal/sql-relational-core/query-operations';
import type { FullTextDocument } from '../core/full-text-document';
import type { FULL_TEXT_INDEX_TYPE } from '../core/full-text-index-definition';
import type {
  FullTextHeadlineOptions,
  FullTextMatchesOptions,
  FullTextRankOptions,
} from '../core/full-text-options';
import type { TsqueryParser } from '../core/full-text-parsers';
import type { FullTextWeightGroups } from '../core/full-text-weight-groups';
import type { FullTextSearchLanguage } from '../core/text-search-languages';

type CodecTypesBase = Record<string, { readonly input: unknown; readonly output: unknown }>;

type TextualSelfSpec = { readonly traits: readonly ['textual'] };

type TextualSelf<CT extends CodecTypesBase> = TraitExpression<readonly ['textual'], false, CT>;

type NullableTextualSelf<CT extends CodecTypesBase> = TextualSelf<CT> | FullTextColumn<CT>;

type TextOperand<CT extends CodecTypesBase> = CodecExpression<'pg/text@1', false, CT>;

/** A textual column, nullable or not, as an expression rather than a value. */
type FullTextColumn<CT extends CodecTypesBase, Nullable extends boolean = boolean> = Extract<
  TraitExpression<readonly ['textual'], Nullable, CT>,
  { buildAst(): unknown }
>;

/**
 * A full-text index of a table, as the SQL builder's `table.indexes.<name>` gives it. The
 * operation searches the document the index was built over: its weight groups and its language.
 */
export interface FullTextIndexReference<CT extends CodecTypesBase> {
  readonly type: typeof FULL_TEXT_INDEX_TYPE;
  readonly options: {
    readonly weightGroups: FullTextWeightGroups<string>;
    readonly language: FullTextSearchLanguage;
  };
  readonly columns: Readonly<Record<string, FullTextColumn<CT>>>;
}

/** An index whose document is never null: its columns cannot be, or it has more than one, which are each wrapped in `coalesce`. */
type NonNullFullTextIndexReference<CT extends CodecTypesBase> = FullTextIndexReference<CT> &
  (
    | { readonly columns: Readonly<Record<string, FullTextColumn<CT, false>>> }
    | {
        readonly options: {
          readonly weightGroups:
            | readonly [readonly string[], readonly string[], ...(readonly string[])[]]
            | readonly [readonly [string, string, ...string[]]];
        };
      }
  );

/**
 * The document is a full-text index from a table's `indexes`, a textual column, or a
 * `fullTextDocument`. The receiver spec names the column form, which is the one the column methods
 * dispatch on, so its overloads come last, and the one that takes a nullable column last of all.
 */
type FullTextDocumentOperation<
  CT extends CodecTypesBase,
  ResultCodecId extends string,
  Options extends FullTextMatchesOptions,
> = {
  readonly self: TextualSelfSpec;
  readonly impl: {
    (
      index: NonNullFullTextIndexReference<CT>,
      query: TsqueryArgument<CT>,
      options?: WithoutLanguage<Options>,
    ): Expression<{ codecId: ResultCodecId; nullable: false }>;
    (
      index: FullTextIndexReference<CT>,
      query: TsqueryArgument<CT>,
      options?: WithoutLanguage<Options>,
    ): Expression<{ codecId: ResultCodecId; nullable: true }>;
    (
      document: TextualSelf<CT> | FullTextDocument<false>,
      query: TsqueryArgument<CT>,
      options?: Options,
    ): Expression<{ codecId: ResultCodecId; nullable: false }>;
    (
      document: NullableTextualSelf<CT> | FullTextDocument,
      query: TsqueryArgument<CT>,
      options?: Options,
    ): Expression<{ codecId: ResultCodecId; nullable: true }>;
  };
};

/** The options of a full-text operation given an index, which states the language itself. */
type WithoutLanguage<Options> = Omit<Options, 'language'> & { readonly language?: never };

/**
 * The query side of a full-text operation: a `tsquery` expression from a parser or the `tsquery` tag
 * in `full-text`, or a `tsquery` value read back from a query, bound as a `tsquery` parameter. A
 * bare string is not accepted.
 */
export type TsqueryArgument<CT extends CodecTypesBase> = CodecExpression<'pg/tsquery@1', false, CT>;

type TsqueryParserOperation = { readonly impl: TsqueryParser };

type QuotientCodecIds<CT extends CodecTypesBase> = {
  readonly [K in CodecIdsWithTrait<CT, ['numeric']>]: K extends 'pg/unboundedint@1'
    ? 'pg/numeric@1'
    : K;
};

/**
 * The operations, as an object type of its own: a contract that an application exports then names this type once in its emitted declarations, where a type that resolves to another one is written out in full.
 *
 * It must stay a type alias. An interface is not assignable to `Record<string, unknown>`, so the contract would silently have none of these operations.
 */
export type QueryOperationTypes<CT extends CodecTypesBase> = {
  readonly ilike: {
    readonly self: TextualSelfSpec;
    readonly impl: {
      (
        self: TextualSelf<CT>,
        pattern: TextOperand<CT>,
      ): Expression<{ codecId: 'pg/bool@1'; nullable: false }>;
      (
        self: NullableTextualSelf<CT>,
        pattern:
          | TextOperand<CT>
          | Expression<{ codecId: 'pg/text@1'; nullable: boolean; many?: never }>,
      ): Expression<{ codecId: 'pg/bool@1'; nullable: true }>;
    };
  };
  readonly fullTextMatches: FullTextDocumentOperation<CT, 'pg/bool@1', FullTextMatchesOptions>;
  readonly fullTextRank: FullTextDocumentOperation<CT, 'pg/float4@1', FullTextRankOptions>;
  readonly fullTextHeadline: {
    readonly self: TextualSelfSpec;
    readonly impl: {
      (
        self: TextualSelf<CT>,
        query: TsqueryArgument<CT>,
        options?: FullTextHeadlineOptions,
      ): Expression<{ codecId: 'pg/text@1'; nullable: false }>;
      (
        self: NullableTextualSelf<CT>,
        query: TsqueryArgument<CT>,
        options?: FullTextHeadlineOptions,
      ): Expression<{ codecId: 'pg/text@1'; nullable: true }>;
    };
  };
  readonly add: NumericOperationEntry<CT>;
  readonly subtract: NumericOperationEntry<CT>;
  readonly multiply: NumericOperationEntry<CT>;
  readonly divide: NumericOperationEntry<CT, QuotientCodecIds<CT>>;
  readonly websearchToTsquery: TsqueryParserOperation;
  readonly toTsquery: TsqueryParserOperation;
  readonly plaintoTsquery: TsqueryParserOperation;
  readonly phrasetoTsquery: TsqueryParserOperation;
};

/** {@link QueryOperationTypes} as a function of the contract's codec types, for a contract written in TypeScript. */
export interface QueryOperationTypesForCodecs extends QueryOperationTypesFunction {
  readonly queryOperationTypes: QueryOperationTypes<this['codecTypes']>;
}
