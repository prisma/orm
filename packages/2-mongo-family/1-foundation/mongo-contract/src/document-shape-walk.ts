import { valueObjectsWithCoordinates } from '@internal/contract/types';
import type {
  MongoDocumentField,
  MongoDocumentFields,
  MongoDocumentShape,
} from './collection-document-shapes';
import type { MongoContract } from './contract-types';

/** A document shape and its path, such as `documentShapes[0].fields.author.type`. The shape is an entry of a collection's `documentShapes` or a model embedded in one. */
export interface PlacedDocumentShape {
  readonly path: string;
  readonly shape: MongoDocumentShape;
}

/** Each field of `shape` and of its variants, without those of the documents embedded in it. */
export function fieldsOfDocumentShape({
  path,
  shape,
}: PlacedDocumentShape): readonly { readonly path: string; readonly field: MongoDocumentField }[] {
  const fieldsAt = (at: string, fields: MongoDocumentFields) =>
    Object.entries(fields).map(([name, field]) => ({ path: `${at}.fields.${name}`, field }));
  return [
    ...fieldsAt(path, shape.fields),
    ...Object.entries(shape.variants ?? {}).flatMap(([value, { fields }]) =>
      fieldsAt(`${path}.variants.${value}`, fields),
    ),
  ];
}

/** `documentShapes` and every document shape embedded in them, at any depth. */
export function withEmbeddedDocumentShapes(
  documentShapes: readonly MongoDocumentShape[],
): readonly PlacedDocumentShape[] {
  const withEmbedded = (placed: PlacedDocumentShape): readonly PlacedDocumentShape[] => [
    placed,
    ...fieldsOfDocumentShape(placed).flatMap(({ path, field: { type } }) =>
      type.kind === 'document' ? withEmbedded({ path: `${path}.type`, shape: type }) : [],
    ),
  ];
  return documentShapes.flatMap((shape, index) =>
    withEmbedded({ path: `documentShapes[${index}]`, shape }),
  );
}

/** A scalar that storage records, with its place in the contract. `dataType` is undefined only for a scalar in a value object of a contract that 8.0.1 wrote. */
export interface PlacedStoredScalar {
  readonly path: string;
  readonly codecId: string;
  readonly dataType: string | undefined;
}

/** Every scalar in `storage`: those of the documents each collection lists, embedded ones included, and those of value objects. */
export function storedScalarsOf(storage: MongoContract['storage']): readonly PlacedStoredScalar[] {
  const documentFields = Object.entries(storage.namespaces).flatMap(([namespaceId, { entries }]) =>
    Object.entries(entries.collection ?? {}).flatMap(([name, { documentShapes = [] }]) =>
      withEmbeddedDocumentShapes(documentShapes)
        .flatMap(fieldsOfDocumentShape)
        .map(({ path, field: { type } }) => ({
          path: `storage.namespaces.${namespaceId}.entries.collection.${name}.${path}.type`,
          type,
        })),
    ),
  );
  const members = valueObjectsWithCoordinates(storage).flatMap(({ coordinate, valueObject }) =>
    Object.entries(valueObject.fields).map(([name, { type }]) => ({
      path: `storage.namespaces.${coordinate.namespaceId}.entries.valueObject.${coordinate.entityName}.fields.${name}.type`,
      type,
    })),
  );
  return [...documentFields, ...members].flatMap(({ path, type }) =>
    (type.kind === 'union' ? type.members : [type]).flatMap((scalar) =>
      scalar.kind === 'scalar'
        ? [
            {
              path,
              codecId: scalar.codecId,
              dataType: 'dataType' in scalar ? scalar.dataType : undefined,
            },
          ]
        : [],
    ),
  );
}
