import { DOCUMENT_ID } from '@internal/mongo-contract';
import type { BuildRefusal } from './build-refusals';
import type { ModelNode } from './contract-definition';
import { type StoredMember, storedMembersOf } from './stored-members';

/** Two members of one document stored under one name, when at least one is an embed relation. Two fields are refused where the fields are built. */
function sharedNameRefusals(
  members: readonly StoredMember[],
  baseMembers: readonly StoredMember[],
): readonly BuildRefusal[] {
  const byStoredName = new Map(baseMembers.map((member) => [member.storedName, member]));
  return members.flatMap((member): readonly BuildRefusal[] => {
    const { key, storedName } = member;
    const other = byStoredName.get(storedName);
    if (other === undefined) {
      byStoredName.set(storedName, member);
      return [];
    }
    return member.kind === 'field' && other.kind === 'field'
      ? []
      : [{ kind: 'storedNameSharedWithEmbed', key, storedName, other: other.key }];
  });
}

/** A variant's members stored under the name of a field its base keeps unmapped. Every document of the variant holds the base's field too, so it would have two descriptions. */
function sharedWithUnmappedRefusals(
  members: readonly StoredMember[],
  base: ModelNode,
  baseMembers: readonly StoredMember[],
): readonly BuildRefusal[] {
  const mapped = new Set(baseMembers.map(({ storedName }) => storedName));
  const unmapped = new Set(base.unmappedFields?.map(({ storedName }) => storedName));
  return members.flatMap(({ key, storedName }) =>
    unmapped.has(storedName) && !mapped.has(storedName)
      ? [
          {
            kind: 'storedNameSharedWithUnmapped' as const,
            key,
            storedName,
            baseModel: base.modelName,
          },
        ]
      : [],
  );
}

function documentIdRefusal(member: StoredMember): BuildRefusal | undefined {
  if (member.kind === 'embed') {
    const { key, relation } = member;
    return relation.cardinality === '1:N'
      ? { kind: 'embeddedListAsDocumentId', key, embeddedModel: relation.toModel }
      : undefined;
  }
  const { key, field } = member;
  if (field.type.kind !== 'valueObject' || !(field.nullable || field.many)) return undefined;
  return {
    kind: 'valueObjectAsDocumentId',
    key,
    valueObject: field.type.entityName,
    problem: field.many ? 'list' : 'optional',
  };
}

/**
 * Refuses documents a collection cannot hold: two members stored under one name, a member of a variant stored under the name of its base's unmapped field, and an `_id` that is a list of objects or an optional one. An `_id` with a codec is left to `mongoContractRefusalsOf`, and one that only a variant declares to `buildModels`.
 */
export function checkStoredMembers(models: readonly ModelNode[], refusals: BuildRefusal[]): void {
  const modelsByName = new Map(models.map((model) => [model.modelName, model]));
  for (const model of models) {
    const base = model.base === undefined ? undefined : modelsByName.get(model.base.model);
    const members = storedMembersOf(model);
    const baseMembers = base === undefined ? [] : storedMembersOf(base);
    refusals.push(...sharedNameRefusals(members, baseMembers));
    if (base !== undefined) {
      refusals.push(...sharedWithUnmappedRefusals(members, base, baseMembers));
    }
    if (model.collection === undefined || model.owner !== undefined || base !== undefined) continue;
    const id = members.find(({ storedName }) => storedName === DOCUMENT_ID);
    const refusal = id && documentIdRefusal(id);
    if (refusal !== undefined) refusals.push(refusal);
  }
}
