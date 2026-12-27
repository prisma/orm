import type { TraitExpression } from '@internal/sql-relational-core/expression';
import { blindCast } from '@internal/utils/casts';
import type { ExtractedCodecTypes } from './codec-type-map';
import { postgresError } from './errors';
import { describeFullTextIndexProblem, fullTextIndexProblems } from './full-text-index-definition';
import {
  FULL_TEXT_WEIGHTS,
  type FullTextWeightGroups,
  weightGroupsOf,
} from './full-text-weight-groups';

/** A textual column, nullable or not, as an expression rather than a value. */
export type FullTextDocumentColumn = Extract<
  TraitExpression<readonly ['textual'], boolean, ExtractedCodecTypes>,
  { buildAst(): unknown }
>;

/**
 * The weight groups of a search document: each item is one group, strongest first, either one
 * column or a list of columns.
 */
export type FullTextDocumentGroups = readonly (
  | FullTextDocumentColumn
  | readonly FullTextDocumentColumn[]
)[];

type ColumnNullable<Column> = Column extends { readonly returnType: { readonly nullable: false } }
  ? false
  : true;

type ColumnOf<Item> = Item extends readonly (infer Column)[] ? Column : Item;

/** Whether the groups are known to hold more than one column. */
type HasSeveralColumns<Groups extends FullTextDocumentGroups> = Groups extends
  | readonly [unknown, unknown, ...unknown[]]
  | readonly [readonly [unknown, unknown, ...unknown[]]]
  ? true
  : false;

/**
 * Whether the document of these groups can be null: only one column alone can make it so, as more
 * than one are each wrapped in `coalesce`. Groups whose length is not known may hold one column.
 */
export type FullTextDocumentNullable<Groups extends FullTextDocumentGroups> =
  HasSeveralColumns<Groups> extends true
    ? false
    : true extends ColumnNullable<ColumnOf<Groups[number]>>
      ? true
      : false;

/** The columns that make a search document null when they are: see {@link FullTextDocumentNullable}. */
export function nullSourcesOf<Column>(
  weightGroups: FullTextWeightGroups<Column>,
): readonly Column[] {
  const columns = weightGroups.flat();
  return columns.length === 1 ? columns : [];
}

/**
 * A search document built from columns in weight groups, for `fullTextMatches` and `fullTextRank`
 * to search without a full-text index. Postgres uses an index only for a query over the same
 * document, so to search an index, pass the index from the table's `indexes` instead.
 */
export class FullTextDocument<Nullable extends boolean = boolean> {
  readonly weightGroups: FullTextWeightGroups<FullTextDocumentColumn>;
  /** Whether the document can be null, which only a document of one nullable column can. */
  readonly nullable: Nullable;

  private constructor(
    weightGroups: FullTextWeightGroups<FullTextDocumentColumn>,
    nullable: Nullable,
  ) {
    this.weightGroups = weightGroups;
    this.nullable = nullable;
    Object.freeze(this);
  }

  static of<const Groups extends FullTextDocumentGroups>(
    groups: Groups,
  ): FullTextDocument<FullTextDocumentNullable<Groups>> {
    const weightGroups = weightGroupsOf(
      groups,
      (item): item is FullTextDocumentColumn => !Array.isArray(item),
    ).map((group) => [...group]);
    let position = 0;
    const [problem] = fullTextIndexProblems({
      weightGroups: weightGroups.map((group) => group.map(() => String(position++))),
    });
    if (problem !== undefined) {
      throw postgresError(
        'RUNTIME.ARGUMENT_INVALID',
        describeFullTextIndexProblem('fullTextDocument: the document', problem),
        {
          why: `Each weight group takes one of the weights Postgres has, ${FULL_TEXT_WEIGHTS.join(', ')}.`,
          nextActions: [
            { kind: 'user-choice', label: 'Pass one to four weight groups, none of them empty.' },
          ],
          meta: { helper: 'fullTextDocument', argument: 'groups', received: weightGroups.length },
        },
      );
    }
    return new FullTextDocument(
      weightGroups,
      blindCast<
        FullTextDocumentNullable<Groups>,
        'nullSourcesOf applies the same rule to the same columns at run time'
      >(nullSourcesOf(weightGroups).some((column) => column.returnType.nullable)),
    );
  }
}

/**
 * The search document of columns in weight groups, strongest first: `fullTextDocument([[f.title,
 * f.subtitle], [f.body]])`. Each group takes the next weight, `A` to `D`; a column named twice is
 * not refused, because column expressions have no name to compare.
 */
export function fullTextDocument<const Groups extends FullTextDocumentGroups>(
  groups: Groups,
): FullTextDocument<FullTextDocumentNullable<Groups>> {
  return FullTextDocument.of(groups);
}
