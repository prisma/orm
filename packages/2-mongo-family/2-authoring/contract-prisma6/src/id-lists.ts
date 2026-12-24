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

function isOtherSide(relation: IdListRelation, candidate: IdListRelation): boolean {
  return (
    candidate !== relation &&
    candidate.model === relation.targetModel &&
    candidate.targetModel === relation.model &&
    candidate.relationName === relation.relationName
  );
}

/** The warning that lists the many-to-many relations whose two id lists only the Prisma 6 client updates together, or undefined when there are none. */
export function idListsNotSynced(
  relations: readonly IdListRelation[],
): ContractSourceDiagnostic | undefined {
  const sides = (relation: IdListRelation) => [
    relation,
    ...relations.filter((candidate) => isOtherSide(relation, candidate)),
  ];
  const pairs = relations
    .filter((relation, position) =>
      sides(relation).every((side) => relations.indexOf(side) >= position),
    )
    .map(sides);
  return listingWarning({
    code: 'PSL.PRISMA6_MONGO_ID_LISTS_NOT_SYNCED',
    intro:
      'Each side of these many-to-many relations stores a list of ids. The Prisma 6 client updates both lists when it connects or disconnects two documents. Prisma 8 updates only the list you write, and nothing fails when the other one differs: a query from the other side then misses the link, or still finds one you removed. When you move such a write to Prisma 8, write both lists.',
    lines: pairs.map((pair) =>
      pair.map(({ model, field, idList }) => `${model}.${idList} (${field})`).join(' and '),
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
  return `Relation field "${model}.${relation}" uses the id list "${model}.${idList}", which is stored as "${storedName}". Prisma 6 keeps the ids of this relation under "${idList}" all the same: connect, disconnect and include use "${idList}", while reading and writing the field "${idList}" itself uses "${storedName}". One document can hold both, so no contract describes the relation. Remove @map from "${idList}": the Prisma 6 client then uses "${idList}" for both, and no longer sees the ids stored under "${storedName}". So first look for documents that have "${storedName}", and add its ids to "${idList}" in each. After you deploy the change, do it once more for documents written meanwhile, and then remove "${storedName}".`;
}
