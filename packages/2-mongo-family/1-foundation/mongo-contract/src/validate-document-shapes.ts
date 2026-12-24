import type { ContractModel } from '@internal/contract/types';
import { valueObjectAt } from '@internal/contract/types';
import { ifDefined } from '@internal/utils/defined';
import {
  declaredDocumentShapeOf,
  type MongoDocumentField,
  type MongoDocumentFields,
  type MongoDocumentShape,
} from './collection-document-shapes';
import { collectionRootModelsOf } from './collection-root-models';
import type { MongoContract, MongoModelStorage } from './contract-types';
import {
  documentFieldSetsOf,
  documentShapesWithin,
  type PlacedDocumentShape,
} from './document-shape-walk';
import { mongoModelsOf } from './mongo-models';
import { isSameStoredField } from './normal-form';
import { isEmbedRelation } from './relation-fields';
import {
  DOCUMENT_ID,
  hasOwnFieldStoredAs,
  ownEmbedStoredNamesOf,
  unsupportedStoredNameReason,
} from './stored-names';

type Models = Readonly<Record<string, ContractModel<MongoModelStorage>>>;

function entryIn<Entry>(
  entries: Readonly<Record<string, Entry>> | undefined,
  name: string,
): Entry | undefined {
  return entries !== undefined && Object.hasOwn(entries, name) ? entries[name] : undefined;
}

function collectionsOf(contract: MongoContract) {
  return Object.values(contract.storage.namespaces).flatMap((namespace) =>
    Object.entries(namespace.entries.collection ?? {}),
  );
}

function fieldErrors(
  storage: MongoContract['storage'],
  location: string,
  { type, many, dict, valueSet }: MongoDocumentField,
): readonly string[] {
  const errors: string[] = [];
  if (type.kind === 'valueObject' && valueObjectAt(storage, type) === undefined) {
    errors.push(
      `${location} refers to value object "${type.entityName}" in storage namespace "${type.namespaceId}", which storage does not have`,
    );
  }
  if (valueSet !== undefined && valueSet.spaceId === undefined) {
    const { namespaceId, entityName } = valueSet;
    const valueSets = entryIn(storage.namespaces, namespaceId)?.entries['valueSet'];
    if (entryIn(valueSets, entityName) === undefined) {
      errors.push(
        `${location} refers to value set "${entityName}" in storage namespace "${namespaceId}", which storage does not have`,
      );
    }
  }
  if (many && dict) errors.push(`${location} cannot be both a list ("many") and a dictionary`);
  return errors;
}

function discriminatorErrors(
  location: string,
  { fields, discriminator, variants }: MongoDocumentShape,
): readonly string[] {
  if (discriminator === undefined && variants === undefined) return [];
  if (discriminator === undefined || variants === undefined) {
    const [present, missing] =
      variants === undefined ? ['discriminator', 'variants'] : ['variants', 'discriminator'];
    return [`${location} has "${present}" but no "${missing}"; the two are written together`];
  }
  const errors: string[] = [];
  const field = entryIn(fields, discriminator);
  if (field === undefined) {
    errors.push(
      `${location} names "${discriminator}" as its discriminator, which is not one of its fields`,
    );
  } else if (field.type.kind !== 'scalar' || field.nullable || field.many || field.dict) {
    errors.push(
      `${location} has discriminator "${discriminator}", which must be a required field that holds one scalar value`,
    );
  }
  if (Object.keys(variants).length === 0) {
    errors.push(`${location} has a discriminator but an empty "variants"`);
  }
  for (const [value, variant] of Object.entries(variants)) {
    for (const name of Object.keys(variant.fields).filter((name) => Object.hasOwn(fields, name))) {
      errors.push(
        `${location} variant "${value}" repeats field "${name}", which every document of the entry has`,
      );
    }
  }
  return errors;
}

function documentIdErrors(location: string, { fields }: MongoDocumentShape): readonly string[] {
  const id = entryIn(fields, DOCUMENT_ID);
  if (id !== undefined && !id.nullable && !id.many) return [];
  return [
    `${location} must have a field "${DOCUMENT_ID}" that is required and not a list, since every document has an _id`,
  ];
}

function pathText(path: PlacedDocumentShape['path']): string {
  return path.map((key) => (typeof key === 'number' ? `[${key}]` : `.${key}`)).join('');
}

/** What is wrong with the `documentShapes` of one collection on their own, without its models. */
function shapeErrors(
  storage: MongoContract['storage'],
  collectionName: string,
  shapes: readonly MongoDocumentShape[],
): readonly string[] {
  const locationOf = (path: PlacedDocumentShape['path']) =>
    `Collection "${collectionName}" documentShapes${pathText(path)}`;
  return [
    ...shapes.flatMap((shape, index) => documentIdErrors(locationOf([index]), shape)),
    ...documentShapesWithin(shapes).flatMap((placed) => [
      ...discriminatorErrors(locationOf(placed.path), placed.shape),
      ...documentFieldSetsOf(placed).flatMap(({ path, fields }) =>
        Object.entries(fields).flatMap(([name, field]) => {
          const location = locationOf([...path, name]);
          const unsupported = unsupportedStoredNameReason(name);
          return [
            ...(unsupported === undefined ? [] : [`${location} ${unsupported}`]),
            ...fieldErrors(storage, location, field),
          ];
        }),
      ),
    ]),
  ];
}

/**
 * The stored names under which `stored` lacks a field of `declared`, or holds it with another type, nullability or list setting. `stored` may hold more, since documents may hold fields no model maps.
 */
function fieldsNotHeld(
  declared: MongoDocumentFields,
  stored: MongoDocumentFields,
): readonly string[] {
  return Object.entries(declared).flatMap(([name, field]) => {
    const held = entryIn(stored, name);
    if (held === undefined) return [name];
    if (field.type.kind !== 'document' || held.type.kind !== 'document') {
      return isSameStoredField(field, held) ? [] : [name];
    }
    return isSameStoredField({ ...field, type: held.type }, held)
      ? fieldsNotHeld(field.type.fields, held.type.fields).map((nested) => `${name}.${nested}`)
      : [name];
  });
}

/** Where the entry `stored` does not hold the documents a root model declares: each place is missing from the entry or differs from the model. */
function differencesFrom(
  declared: MongoDocumentShape,
  stored: MongoDocumentShape,
): readonly string[] {
  const ownFields = fieldsNotHeld(declared.fields, stored.fields).map((name) => `field "${name}"`);
  if (declared.discriminator !== stored.discriminator) {
    return [...ownFields, 'its discriminator'];
  }
  const variants = Object.entries(declared.variants ?? {}).flatMap(([value, { fields }]) => {
    const variant = entryIn(stored.variants, value);
    return variant === undefined
      ? [`variant "${value}"`]
      : fieldsNotHeld(fields, { ...stored.fields, ...variant.fields }).map(
          (name) => `field "${name}" of variant "${value}"`,
        );
  });
  return [...ownFields, ...variants];
}

/** `models` without the embed relations and variants that point into another contract space, whose models this contract does not have. */
function withinThisSpace(models: Models): Models {
  return Object.fromEntries(
    Object.entries(models).map(([name, model]) => [
      name,
      {
        ...model,
        relations: Object.fromEntries(
          Object.entries(model.relations).filter(
            ([, relation]) => !(isEmbedRelation(relation) && relation.to.space !== undefined),
          ),
        ),
        ...ifDefined(
          'variants',
          model.variants &&
            Object.fromEntries(
              Object.entries(model.variants).filter(([, variant]) => variant.space === undefined),
            ),
        ),
      },
    ]),
  );
}

/** The documents root model `name` declares, without the `_id` MongoDB adds when the model declares none; undefined for a model embedded inside itself, which the ownership rule refuses. */
function declaredBy(models: Models, name: string): MongoDocumentShape | undefined {
  const model = entryIn(models, name);
  const declared = declaredDocumentShapeOf(models, name);
  if (model === undefined || !declared.ok) return undefined;
  const declaresId =
    hasOwnFieldStoredAs(model, DOCUMENT_ID) ||
    Object.values(ownEmbedStoredNamesOf(model)).includes(DOCUMENT_ID);
  if (declaresId) return declared.value;
  const { [DOCUMENT_ID]: _, ...fields } = declared.value.fields;
  return { ...declared.value, fields };
}

/** Each root model whose stored fields no single entry of its collection holds. */
function modelErrors(
  models: Models,
  shapesByCollection: ReadonlyMap<string, readonly MongoDocumentShape[]>,
): readonly string[] {
  return Object.entries(collectionRootModelsOf(models)).flatMap(([collection, names]) => {
    const shapes = shapesByCollection.get(collection);
    if (shapes === undefined) return [];
    return names.flatMap((name) => {
      const declared = declaredBy(models, name);
      if (declared === undefined) return [];
      const [closest] = shapes
        .map((shape) => differencesFrom(declared, shape))
        .sort((a, b) => a.length - b.length);
      if (closest?.length === 0) return [];
      const why = closest === undefined ? '' : `; the closest one differs in ${closest.join(', ')}`;
      return [
        `Collection "${collection}" has no entry in documentShapes that holds the documents of model "${name}" as the model declares them${why}`,
      ];
    });
  });
}

function isStoredInside(models: Models, name: string, container: string): boolean {
  const seen = new Set<string>();
  for (let each: string | undefined = name; each !== undefined && !seen.has(each); ) {
    if (each === container) return true;
    seen.add(each);
    each = entryIn(models, each)?.owner;
  }
  return false;
}

function embedProblem(
  models: Models,
  name: string,
  model: ContractModel<MongoModelStorage>,
  target: ContractModel<MongoModelStorage>,
  targetName: string,
): string | undefined {
  if (model.base !== undefined) return `but "${name}" is a variant, which cannot embed a model`;
  if (target.base !== undefined) return `which is a variant of "${target.base.model}"`;
  if (isStoredInside(models, name, targetName)) return `which already holds "${name}"`;
  if (target.owner === undefined) return 'which names no owner';
  return undefined;
}

/** Each way the models break the rule that a model is stored in its own collection or inside its owner, beyond those `validateMongoStorage` refuses in every contract. */
function ownershipErrors(models: Models): readonly string[] {
  return Object.entries(models).flatMap(([name, model]) => {
    const errors: string[] = [];
    if (model.owner !== undefined && model.storage.collection !== undefined) {
      errors.push(
        `Model "${name}" has owner "${model.owner}" and collection "${model.storage.collection}", but a model is stored in one place only`,
      );
    }
    if (model.owner !== undefined && model.base !== undefined) {
      errors.push(
        `Model "${name}" has owner "${model.owner}", but it is a variant of "${model.base.model}" and is stored with it`,
      );
    }
    for (const [relationName, relation] of Object.entries(model.relations)) {
      if (relation.to.space !== undefined) continue;
      const targetName = relation.to.model;
      const target = entryIn(models, targetName);
      if (target === undefined) continue;
      if (!isEmbedRelation(relation)) {
        if (target.storage.collection === undefined) {
          errors.push(
            `Relation "${name}.${relationName}" refers to documents of model "${targetName}", which has no collection`,
          );
        }
        continue;
      }
      const problem = embedProblem(models, name, model, target, targetName);
      if (problem !== undefined) {
        errors.push(`Relation "${name}.${relationName}" embeds model "${targetName}", ${problem}`);
      }
    }
    return errors;
  });
}

function rootErrors(contract: MongoContract): readonly string[] {
  return Object.entries(contract.roots).flatMap(([root, { namespace, model, space }]) => {
    const target =
      space === undefined ? entryIn(mongoModelsOf(contract.domain, namespace), model) : undefined;
    return target === undefined || target.storage.collection !== undefined
      ? []
      : [`Root "${root}" names model "${model}", which has no collection`];
  });
}

/**
 * What is wrong with the `documentShapes` a contract records, and with its models beside them. Empty for a contract that records none: 8.0.1 wrote no `documentShapes`, and its files still load. Every check stays inside the contract and needs no codec, because a client runs them when it starts.
 *
 * `storedNamesAreComplete` says that every field of every model has a stored name, without which the models' documents cannot be worked out.
 */
export function documentShapeErrors(
  contract: MongoContract,
  storedNamesAreComplete: boolean,
): readonly string[] {
  const collections = collectionsOf(contract);
  const shapesByCollection = new Map(
    collections.flatMap(([name, { documentShapes }]) =>
      documentShapes === undefined ? [] : [[name, documentShapes] as const],
    ),
  );
  if (shapesByCollection.size === 0) return [];
  const namespaces = Object.keys(contract.domain.namespaces).map((namespaceId) =>
    mongoModelsOf(contract.domain, namespaceId),
  );
  return [
    ...collections.flatMap(([name, { documentShapes }]) =>
      documentShapes === undefined
        ? [`Collection "${name}" has no documentShapes, but other collections of the contract do`]
        : shapeErrors(contract.storage, name, documentShapes),
    ),
    ...namespaces.flatMap(ownershipErrors),
    ...rootErrors(contract),
    ...(storedNamesAreComplete
      ? namespaces.flatMap((models) => modelErrors(withinThisSpace(models), shapesByCollection))
      : []),
  ];
}
