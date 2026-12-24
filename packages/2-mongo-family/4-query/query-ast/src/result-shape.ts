import type { JsonValue } from '@internal/contract/types';
import { ifDefined } from '@internal/utils/defined';
import type { NonExhaustive } from '@internal/utils/types';

export type MongoResultShape =
  | {
      readonly kind: 'document';
      readonly fields: Readonly<Record<string, MongoFieldShape>>;
      /** The other models whose documents the collection stores with nothing to tell them apart, so a document that does not fit may be one of theirs. */
      readonly otherModels?: readonly string[];
    }
  | { readonly kind: 'unknown' };

/** What a field that is not nullable reads as when the document has no value for it, or `null`. */
export type MongoWhenMissing = NonExhaustive<{ readonly kind: 'empty-list' }, 'kind'>;

export type MongoFieldShape =
  | {
      readonly kind: 'leaf';
      readonly codecId: string;
      readonly nullable: boolean;
      /** The members of the enum that types the field, in the form `contract.json` holds them. */
      readonly members?: readonly JsonValue[];
    }
  | {
      readonly kind: 'document';
      readonly nullable: boolean;
      readonly fields: Readonly<Record<string, MongoFieldShape>>;
      /** A stored document of the plan's collection inside a command result, such as the document an insert returns: a decode failure in it names its `_id` and gives the field's path from it. */
      readonly row?: true;
      /** The relation that included this document, and the collection that stores it. Unlike a `row`, it was joined into the document that was read, which a decode failure in it names, with the field's path from there. */
      readonly relation?: { readonly name: string; readonly collection: string };
    }
  | {
      readonly kind: 'array';
      readonly nullable: boolean;
      readonly element: MongoFieldShape;
      readonly whenMissing?: MongoWhenMissing;
    }
  | { readonly kind: 'unknown' };

function frozenJson(value: JsonValue): JsonValue {
  if (typeof value !== 'object' || value === null) return value;
  if (isJsonList(value)) return Object.freeze(value.map(frozenJson));
  return Object.freeze(
    Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, frozenJson(entry)])),
  );
}

function isJsonList(value: JsonValue): value is readonly JsonValue[] {
  return Array.isArray(value);
}

export function freezeMongoFieldShape(shape: MongoFieldShape): MongoFieldShape {
  switch (shape.kind) {
    case 'unknown':
      return Object.freeze({ kind: 'unknown' as const });
    case 'leaf':
      return Object.freeze({
        kind: 'leaf' as const,
        codecId: shape.codecId,
        nullable: shape.nullable,
        ...ifDefined(
          'members',
          shape.members === undefined ? undefined : Object.freeze(shape.members.map(frozenJson)),
        ),
      });
    case 'document':
      return Object.freeze({
        kind: 'document' as const,
        nullable: shape.nullable,
        fields: freezeFields(shape.fields),
        ...ifDefined('row', shape.row),
        ...ifDefined(
          'relation',
          shape.relation === undefined ? undefined : Object.freeze({ ...shape.relation }),
        ),
      });
    case 'array':
      return Object.freeze({
        kind: 'array' as const,
        nullable: shape.nullable,
        element: freezeMongoFieldShape(shape.element),
        ...ifDefined(
          'whenMissing',
          shape.whenMissing === undefined ? undefined : Object.freeze({ ...shape.whenMissing }),
        ),
      });
    default: {
      const _exhaustive: never = shape;
      return _exhaustive;
    }
  }
}

function freezeFields(
  fields: Readonly<Record<string, MongoFieldShape>>,
): Readonly<Record<string, MongoFieldShape>> {
  return Object.freeze(
    Object.fromEntries(
      Object.entries(fields).map(([name, shape]) => [name, freezeMongoFieldShape(shape)]),
    ),
  );
}

export function freezeMongoResultShape(shape: MongoResultShape): MongoResultShape {
  if (shape.kind === 'unknown') {
    return Object.freeze({ kind: 'unknown' as const });
  }
  return Object.freeze({
    kind: 'document' as const,
    fields: freezeFields(shape.fields),
    ...ifDefined(
      'otherModels',
      shape.otherModels === undefined ? undefined : Object.freeze([...shape.otherModels]),
    ),
  });
}
