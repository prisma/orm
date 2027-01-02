import type { ContractSourceDiagnostic } from '@internal/config/config-types';
import type { PslSpan } from '@internal/psl-parser';
import { relationsWarning } from './warnings';

/** A relation field over a list of ids, on one side of a many-to-many relation. */
export interface IdListRelation {
  readonly model: string;
  readonly field: string;
  readonly targetModel: string;
  readonly relationName: string | undefined;
  readonly idList: string;
  readonly sourceId: string;
  readonly span: PslSpan;
}

function areTwoSides(one: IdListRelation, other: IdListRelation): boolean {
  return (
    other.model === one.targetModel &&
    other.targetModel === one.model &&
    other.relationName === one.relationName
  );
}

/** The warning that lists the many-to-many relations whose two id lists only the Prisma 6 client updates together, or undefined when there are none. */
export function idListsWarning(
  relations: readonly IdListRelation[],
): ContractSourceDiagnostic | undefined {
  const pairs = relations.flatMap((relation, position) => {
    const otherSide = relations.slice(position + 1).find((other) => areTwoSides(relation, other));
    return otherSide === undefined ? [] : [[relation, otherSide]];
  });
  return relationsWarning({
    code: 'PSL.PRISMA6_MONGO_ID_LISTS_NOT_SYNCED',
    intro:
      'Each side of these many-to-many relations stores a list of ids. The Prisma 6 client updates both lists when it connects or disconnects two documents. Prisma 8 updates only the list you write, and nothing fails when the other one differs: a query from the other side then misses the link, or still finds one you removed. When you move such a write to Prisma 8, write both lists, with `addToSet` to link and `pull` to unlink.',
    lines: pairs.map((pair) =>
      pair
        .map(
          ({ model, field, targetModel, idList }) =>
            `${model}.${field} (${targetModel}) with ${model}.${idList}`,
        )
        .join(' and '),
    ),
    first: pairs[0]?.[0],
  });
}

export function mappedIdListProblem(input: {
  readonly model: string;
  readonly relation: string;
  readonly idList: string;
  readonly storedName: string;
}): string {
  const { model, relation, idList, storedName } = input;
  return `Relation field "${model}.${relation}" uses the id list "${model}.${idList}", which is stored as "${storedName}". Prisma 6 keeps its ids in two places: connect, disconnect and include use the stored field "${idList}", while reading or writing "${idList}" itself uses "${storedName}", because of its @map. Prisma 8 can read only one of them, so it can't load this relation. Remove @map from "${idList}". The Prisma 6 client then no longer sees the ids under "${storedName}", so copy them to "${idList}" before you deploy that change, and once more after the old application has stopped. The error reference has both updates.`;
}
