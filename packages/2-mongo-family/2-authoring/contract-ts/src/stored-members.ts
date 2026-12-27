import { type FieldKey, modelFieldKey, type RelationKey } from './build-refusals';
import type { EmbedRelationNode, FieldNode, ModelNode, RelationNode } from './contract-definition';

/** A field or embed relation of a model, with the name documents store it under. */
export type StoredMember = { readonly storedName: string } & (
  | { readonly kind: 'field'; readonly key: FieldKey; readonly field: FieldNode }
  | { readonly kind: 'embed'; readonly key: RelationKey; readonly relation: EmbedRelationNode }
);

function isEmbed(relation: RelationNode): relation is EmbedRelationNode {
  return relation.on === undefined;
}

/** The own fields and embed relations of a model, with their stored names. */
export function storedMembersOf({
  modelName,
  fields,
  relations = [],
  storageRelations = {},
}: ModelNode): readonly StoredMember[] {
  return [
    ...fields.map((field) => ({
      kind: 'field' as const,
      key: modelFieldKey(modelName, field.fieldName),
      storedName: field.storedName ?? field.fieldName,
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
