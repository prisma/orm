import type { ContractSourceDiagnostic } from '@internal/config/config-types';
import type { PslSpan } from '@internal/psl-parser';
import { listingWarning } from './warnings';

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
export function idListsNotSynced(
  relations: readonly IdListRelation[],
): ContractSourceDiagnostic | undefined {
  const pairs = relations.flatMap((relation, position) => {
    const otherSide = relations.slice(position + 1).find((other) => areTwoSides(relation, other));
    return otherSide === undefined ? [] : [[relation, otherSide]];
  });
  return listingWarning({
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
  return `Relation field "${model}.${relation}" uses the id list "${model}.${idList}", which is stored as "${storedName}". Prisma 6 keeps the ids of this relation under "${idList}" all the same: connect, disconnect and include use "${idList}", while reading and writing the field "${idList}" itself uses "${storedName}". One document can hold both, so no contract describes the relation. Remove @map from "${idList}": the Prisma 6 client then uses "${idList}" for both, and no longer sees the ids stored under "${storedName}". So copy those to "${idList}" in every document that has them, once before you deploy the change and once as soon as the last instance of the old application has stopped. The second time, apply only what changed since the first, or links removed in between come back. The error reference has both updates.`;
}
