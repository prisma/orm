import type { JsonValue } from '@internal/contract/types';
import { ifDefined } from '@internal/utils/defined';
import type { NonExhaustive } from '@internal/utils/types';

export type MongoResultShape =
  | { readonly kind: 'document'; readonly fields: Readonly<Record<string, MongoFieldShape>> }
  | { readonly kind: 'unknown' };

/** A required relation that a read includes. If the related document does not exist, the read fails, and its error names these values. */
export interface MongoRequiredRelation {
  /** The name of the relation. */
  readonly relation: string;
  /** The model's name for the field that holds the key. */
  readonly keyField: string;
  /** The name of that field in the stored documents. */
  readonly storedKeyField: string;
  readonly relatedModel: string;
  /** The field of the related model that the key refers to, as that model names it. */
  readonly referencedField: string;
}

export type MongoFieldShape =
  | {
      readonly kind: 'leaf';
      readonly codecId: string;
      readonly nullable: boolean;
      /** The members of the enum that types the field, in the form `contract.json` holds them. A value that is none of them is refused. */
      readonly members?: readonly JsonValue[];
    }
  | {
      readonly kind: 'document';
      readonly nullable: boolean;
      readonly fields: Readonly<Record<string, MongoFieldShape>>;
      /** A stored document of the plan's collection inside a command result, such as the document an insert returns: a decode failure in it names its `_id` and gives the field's path from it. */
      readonly row?: true;
      /** Set only on a document that an include joined into the one that was read: the collection that stores it. A decode failure in it names this collection and its own `_id`, and gives the field's path from it. */
      readonly collection?: string;
      /** Set only beside `collection`, when the relation is required. */
      readonly requiredRelation?: MongoRequiredRelation;
    }
  | {
      readonly kind: 'array';
      readonly nullable: boolean;
      readonly element: MongoFieldShape;
      /** What a read returns for a required list whose key is missing from the document, or stored as `null`. */
      readonly whenMissing?: NonExhaustive<{ readonly kind: 'empty-list' }, 'kind'>;
    }
  | { readonly kind: 'unknown' };

export function freezeMongoFieldShape(shape: MongoFieldShape): MongoFieldShape {
  switch (shape.kind) {
    case 'unknown':
      return Object.freeze({ kind: 'unknown' as const });
    case 'leaf':
      return Object.freeze({
        kind: 'leaf' as const,
        codecId: shape.codecId,
        nullable: shape.nullable,
        ...(shape.members === undefined
          ? {}
          : { members: Object.freeze(structuredClone(shape.members)) }),
      });
    case 'document': {
      const fields: Record<string, MongoFieldShape> = {};
      for (const [k, v] of Object.entries(shape.fields)) {
        fields[k] = freezeMongoFieldShape(v);
      }
      return Object.freeze({
        kind: 'document' as const,
        nullable: shape.nullable,
        fields: Object.freeze(fields),
        ...ifDefined('row', shape.row),
        ...ifDefined('collection', shape.collection),
        ...ifDefined(
          'requiredRelation',
          shape.requiredRelation === undefined
            ? undefined
            : Object.freeze({ ...shape.requiredRelation }),
        ),
      });
    }
    case 'array':
      return Object.freeze({
        kind: 'array' as const,
        nullable: shape.nullable,
        element: freezeMongoFieldShape(shape.element),
        ...(shape.whenMissing === undefined
          ? {}
          : { whenMissing: Object.freeze({ ...shape.whenMissing }) }),
      });
    default: {
      const _exhaustive: never = shape;
      return _exhaustive;
    }
  }
}

export function freezeMongoResultShape(shape: MongoResultShape): MongoResultShape {
  if (shape.kind === 'unknown') {
    return Object.freeze({ kind: 'unknown' as const });
  }
  const fields: Record<string, MongoFieldShape> = {};
  for (const [k, v] of Object.entries(shape.fields)) {
    fields[k] = freezeMongoFieldShape(v);
  }
  return Object.freeze({
    kind: 'document' as const,
    fields: Object.freeze(fields),
  });
}
