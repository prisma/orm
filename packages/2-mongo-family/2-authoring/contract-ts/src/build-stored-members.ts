import { DOCUMENT_ID } from '@internal/mongo-contract';
import { storedNameOf } from './build-models';
import {
  type BuildRefusal,
  type FieldKey,
  modelFieldKey,
  type RelationKey,
} from './build-refusals';
import type { EmbedRelationNode, FieldNode, ModelNode, RelationNode } from './contract-definition';

/** A field or embed relation of a model, with the name documents store it under. */
type StoredMember = { readonly storedName: string } & (
  | { readonly kind: 'field'; readonly key: FieldKey; readonly field: FieldNode }
  | { readonly kind: 'embed'; readonly key: RelationKey; readonly relation: EmbedRelationNode }
);

function isEmbed(relation: RelationNode): relation is EmbedRelationNode {
  return relation.on === undefined;
}

function storedMembersOf({
  modelName,
  fields,
  relations = [],
  storageRelations = {},
}: ModelNode): readonly StoredMember[] {
  return [
    ...fields.map((field) => ({
      kind: 'field' as const,
      key: modelFieldKey(modelName, field.fieldName),
      storedName: storedNameOf(field),
      field,
    })),
    ...relations.filter(isEmbed).map((relation) => {
      const { relationName } = relation;
      const stored = Object.hasOwn(storageRelations, relationName)
        ? storageRelations[relationName]
        : undefined;
      return {
        kind: 'embed' as const,
        key: { kind: 'relation' as const, model: modelName, relation: relationName },
        storedName: stored?.field ?? relationName,
        relation,
      };
    }),
  ];
}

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

/** Whether `field` is the `_id` MongoDB adds to a document inserted without one. */
function isAddedDocumentId({ type, nullable, many, enumName }: FieldNode): boolean {
  return (
    type.kind === 'scalar' &&
    type.codecId === 'mongo/objectId@1' &&
    !nullable &&
    !many &&
    enumName === undefined
  );
}

function rootDocumentIdRefusal(member: StoredMember): BuildRefusal | undefined {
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

function variantDocumentIdRefusal(
  member: StoredMember,
  baseModel: string,
): BuildRefusal | undefined {
  return member.kind === 'field' && !isAddedDocumentId(member.field)
    ? { kind: 'documentIdOnVariant', key: member.key, baseModel }
    : undefined;
}

/**
 * Refuses documents a collection cannot hold: two members stored under one name, an `_id` whose type only a variant declares, and an `_id` that is a list of objects or an optional one. An `_id` with a codec is left to `mongoContractRefusalsOf`.
 */
export function checkStoredMembers(models: readonly ModelNode[], refusals: BuildRefusal[]): void {
  const modelsByName = new Map(models.map((model) => [model.modelName, model]));
  for (const model of models) {
    const base = model.base === undefined ? undefined : modelsByName.get(model.base.model);
    const members = storedMembersOf(model);
    const baseMembers = base === undefined ? [] : storedMembersOf(base);
    refusals.push(...sharedNameRefusals(members, baseMembers));
    if (model.collection === undefined || model.owner !== undefined) continue;
    const isDocumentId = ({ storedName }: StoredMember) => storedName === DOCUMENT_ID;
    const id = members.find(isDocumentId);
    if (id === undefined || baseMembers.some(isDocumentId)) continue;
    const refusal =
      base === undefined ? rootDocumentIdRefusal(id) : variantDocumentIdRefusal(id, base.modelName);
    if (refusal !== undefined) refusals.push(refusal);
  }
}
