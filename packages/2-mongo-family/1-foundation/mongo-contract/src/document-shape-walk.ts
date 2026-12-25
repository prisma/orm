import type { MongoDocumentFields, MongoDocumentShape } from './collection-document-shapes';

/** A document shape inside a collection's `documentShapes`: an entry, or an embedded model written in place in one. */
export interface PlacedDocumentShape {
  /** The keys that lead from the list to the shape, such as `[0, 'fields', 'author', 'type']`. */
  readonly path: readonly (string | number)[];
  readonly shape: MongoDocumentShape;
}

/** A set of fields of a document shape: those every document has, or those a variant adds. */
export interface PlacedDocumentFields {
  readonly path: readonly (string | number)[];
  readonly fields: MongoDocumentFields;
}

/** `path` as error messages write it, such as `[0].fields.author.type`. */
export function pathText(path: PlacedDocumentShape['path']): string {
  return path.map((key) => (typeof key === 'number' ? `[${key}]` : `.${key}`)).join('');
}

/** The fields every document of `shape` has, followed by those of each variant. */
export function documentFieldSetsOf({
  path,
  shape,
}: PlacedDocumentShape): readonly PlacedDocumentFields[] {
  return [
    { path: [...path, 'fields'], fields: shape.fields },
    ...Object.entries(shape.variants ?? {}).map(([value, variant]) => ({
      path: [...path, 'variants', value, 'fields'],
      fields: variant.fields,
    })),
  ];
}

function withEmbeddedShapes(placed: PlacedDocumentShape): readonly PlacedDocumentShape[] {
  const embedded = documentFieldSetsOf(placed).flatMap(({ path, fields }) =>
    Object.entries(fields).flatMap(([name, { type }]) =>
      type.kind === 'document'
        ? withEmbeddedShapes({ path: [...path, name, 'type'], shape: type })
        : [],
    ),
  );
  return [placed, ...embedded];
}

/** Every document shape in a collection's `documentShapes`: each entry, and each embedded model at any depth. */
export function documentShapesWithin(
  shapes: readonly MongoDocumentShape[],
): readonly PlacedDocumentShape[] {
  return shapes.flatMap((shape, index) => withEmbeddedShapes({ path: [index], shape }));
}
