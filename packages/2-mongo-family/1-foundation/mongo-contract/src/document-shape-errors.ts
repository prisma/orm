import { valueObjectAt } from '@internal/contract/types';
import type { MongoContract } from './contract-types';
import {
  fieldsOfDocumentShape,
  type PlacedDocumentShape,
  storedScalarsOf,
  withEmbeddedDocumentShapes,
} from './document-shape-walk';

type Storage = MongoContract['storage'];

function discriminatorErrors({
  path,
  shape: { fields, discriminator, variants },
}: PlacedDocumentShape): readonly string[] {
  if (discriminator === undefined && variants === undefined) return [];
  if (discriminator === undefined || variants === undefined) {
    const [present, missing] =
      variants === undefined ? ['discriminator', 'variants'] : ['variants', 'discriminator'];
    return [`${path} has "${present}" but no "${missing}"; the two are written together`];
  }
  return [
    ...(Object.hasOwn(fields, discriminator)
      ? []
      : [`${path} names "${discriminator}" as its discriminator, which is not one of its fields`]),
    ...Object.entries(variants).flatMap(([value, variant]) =>
      Object.keys(variant.fields)
        .filter((name) => Object.hasOwn(fields, name))
        .map(
          (name) =>
            `${path} lists field "${name}" both in its own fields and in those of variant "${value}"`,
        ),
    ),
  ];
}

/** Each field that is both a list and a dictionary, and each value object and value set that a field names and storage does not have. A value set of another contract space is not looked up. */
function fieldErrors(storage: Storage, placed: PlacedDocumentShape): readonly string[] {
  return fieldsOfDocumentShape(placed).flatMap(
    ({ path, field: { type, many, dict, valueSet } }) => {
      const errors: string[] = [];
      if (many && dict) errors.push(`${path} cannot have both "many" and "dict"`);
      if (type.kind === 'valueObject' && valueObjectAt(storage, type) === undefined) {
        errors.push(
          `${path} refers to value object "${type.entityName}" in storage namespace "${type.namespaceId}", which storage does not have`,
        );
      }
      if (valueSet !== undefined && valueSet.spaceId === undefined) {
        const { namespaceId, entityName } = valueSet;
        const valueSets = Object.hasOwn(storage.namespaces, namespaceId)
          ? storage.namespaces[namespaceId]?.entries['valueSet']
          : undefined;
        if (valueSets === undefined || !Object.hasOwn(valueSets, entityName)) {
          errors.push(
            `${path} refers to value set "${entityName}" in storage namespace "${namespaceId}", which storage does not have`,
          );
        }
      }
      return errors;
    },
  );
}

/** What to do about a contract whose parts contradict each other. */
export const DAMAGED_CONTRACT_ADVICE =
  'contract.json is generated: run `contract emit` to write it again. If this is a saved copy in a migration, restore it from version control.';

/**
 * What is wrong with the `documentShapes` a contract records, as far as its storage alone can tell: they are not compared with the models (ADR 360). Empty for a contract that records none, such as one that 8.0.1 wrote.
 */
export function documentShapeErrors(storage: Storage): readonly string[] {
  const collections = Object.values(storage.namespaces).flatMap(({ entries }) =>
    Object.entries(entries.collection ?? {}),
  );
  if (collections.every(([, { documentShapes }]) => documentShapes === undefined)) return [];
  return [
    ...collections.flatMap(([name, { documentShapes }]) =>
      documentShapes === undefined
        ? [`Collection "${name}" has no documentShapes, but other collections of the contract do`]
        : withEmbeddedDocumentShapes(documentShapes)
            .flatMap((placed) => [...discriminatorErrors(placed), ...fieldErrors(storage, placed)])
            .map((error) => `Collection "${name}" ${error}`),
    ),
    ...storedScalarsOf(storage).flatMap(({ path, dataType }) =>
      dataType === undefined
        ? [
            `${path} has no "dataType". A contract that records documentShapes must record the data type of every scalar`,
          ]
        : [],
    ),
  ];
}
