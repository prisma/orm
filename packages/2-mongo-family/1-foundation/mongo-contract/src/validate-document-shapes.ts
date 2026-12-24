import type { ContractModel, CrossReference } from '@internal/contract/types';
import { valueObjectAt } from '@internal/contract/types';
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
  pathText,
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

type DocumentShapes = readonly MongoDocumentShape[];

function collectionsOf(contract: MongoContract) {
  return Object.entries(contract.storage.namespaces).flatMap(([namespaceId, namespace]) =>
    Object.entries(namespace.entries.collection ?? {}).map(([name, { documentShapes }]) => ({
      namespaceId,
      name,
      documentShapes,
    })),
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

/** What is wrong with the `documentShapes` of one collection on their own, without its models. */
function shapeErrors(
  storage: MongoContract['storage'],
  collectionName: string,
  shapes: DocumentShapes,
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

function isPlainScalar({ type, valueSet }: MongoDocumentField): boolean {
  return type.kind === 'scalar' && type.typeParams === undefined && valueSet === undefined;
}

/** Whether two fields have the same normal form. A client compares every field when it starts, so plain fields are compared without writing out their content. */
function isSameField(a: MongoDocumentField, b: MongoDocumentField): boolean {
  if (a.nullable !== b.nullable || a.type.kind !== b.type.kind) return false;
  if (a.type.kind === 'scalar' && b.type.kind === 'scalar' && a.type.codecId !== b.type.codecId) {
    return false;
  }
  if (!isPlainScalar(a) || !isPlainScalar(b)) return isSameStoredField(a, b);
  const elementNullable = ({ many }: MongoDocumentField) => (many ? many.elementNullable : false);
  return (
    Boolean(a.many) === Boolean(b.many) &&
    elementNullable(a) === elementNullable(b) &&
    Boolean(a.dict) === Boolean(b.dict)
  );
}

/**
 * The stored names under which `stored` lacks a field of `declared`, or holds it with another type, nullability or list setting. `stored` may hold more, since documents may hold fields no model maps.
 */
function* fieldsNotHeld(
  declared: MongoDocumentFields,
  stored: MongoDocumentFields,
): Generator<string> {
  for (const [name, field] of Object.entries(declared)) {
    const held = entryIn(stored, name);
    if (held === undefined) {
      yield name;
    } else if (field.type.kind !== 'document' || held.type.kind !== 'document') {
      if (!isSameField(field, held)) yield name;
    } else if (isSameStoredField({ ...field, type: held.type }, held)) {
      for (const nested of fieldsNotHeld(field.type.fields, held.type.fields)) {
        yield `${name}.${nested}`;
      }
    } else {
      yield name;
    }
  }
}

/** Where the entry `stored` does not hold the documents a root model declares: each place is missing from the entry or differs from the model. */
function* differencesFrom(
  declared: MongoDocumentShape,
  stored: MongoDocumentShape,
): Generator<string> {
  if (declared.discriminator !== stored.discriminator) yield 'its discriminator';
  for (const name of fieldsNotHeld(declared.fields, stored.fields)) yield `field "${name}"`;
  if (declared.discriminator !== stored.discriminator) return;
  for (const [value, { fields }] of Object.entries(declared.variants ?? {})) {
    const variant = entryIn(stored.variants, value);
    if (variant === undefined) {
      yield `variant "${value}"`;
    } else {
      for (const name of fieldsNotHeld(fields, { ...stored.fields, ...variant.fields })) {
        yield `field "${name}" of variant "${value}"`;
      }
    }
  }
}

/** Whether `stored` holds everything `declared` does, and perhaps more. */
export function holdsDocuments(stored: MongoDocumentShape, declared: MongoDocumentShape): boolean {
  return differencesFrom(declared, stored).next().done === true;
}

/** The documents root model `name` declares, without the `_id` MongoDB adds when the model declares none; undefined for a model embedded inside itself, which the ownership rule refuses. */
export function documentsDeclaredBy(models: Models, name: string): MongoDocumentShape | undefined {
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

/** Each root model of namespace `namespaceId` whose stored fields no single entry of its collection holds. */
function modelErrors(contract: MongoContract, namespaceId: string): readonly string[] {
  const models = mongoModelsOf(contract.domain, namespaceId);
  const { [namespaceId]: own, ...others } = contract.storage.namespaces;
  return Object.entries(collectionRootModelsOf(models)).flatMap(([collection, names]) => {
    const stored = entryIn(own?.entries.collection, collection);
    if (stored === undefined) {
      const other = Object.entries(others).find(
        ([, { entries }]) => entryIn(entries.collection, collection) !== undefined,
      )?.[0];
      return other === undefined
        ? []
        : names.map(
            (name) =>
              `Model "${name}" is in namespace "${namespaceId}", but its collection "${collection}" is in namespace "${other}"`,
          );
    }
    const shapes = stored.documentShapes;
    if (shapes === undefined) return [];
    return names.flatMap((name) => {
      const declared = documentsDeclaredBy(models, name);
      if (declared === undefined || shapes.some((shape) => holdsDocuments(shape, declared)))
        return [];
      const [closest] = shapes
        .map((shape) => [...differencesFrom(declared, shape)])
        .sort((a, b) => a.length - b.length);
      const why = closest === undefined ? '' : `; the closest one differs in ${closest.join(', ')}`;
      return [
        `Collection "${collection}" has no entry in documentShapes that holds the documents of model "${name}" as the model declares them${why}`,
      ];
    });
  });
}

function embeds(owner: ContractModel<MongoModelStorage>, name: string): boolean {
  return Object.values(owner.relations).some(
    (relation) => isEmbedRelation(relation) && relation.to.model === name,
  );
}

/** Follows an owner only when it embeds the model, as the contract builder does. */
function isStoredInside(models: Models, name: string, container: string): boolean {
  const seen = new Set<string>();
  for (let each: string | undefined = name; each !== undefined && !seen.has(each); ) {
    if (each === container) return true;
    seen.add(each);
    const owner: string | undefined = entryIn(models, each)?.owner;
    const ownerModel: ContractModel<MongoModelStorage> | undefined =
      owner === undefined ? undefined : entryIn(models, owner);
    each = ownerModel !== undefined && embeds(ownerModel, each) ? owner : undefined;
  }
  return false;
}

/** Where the model named by `to` is, when that is outside namespace `namespaceId` of this contract. The fields of such a model would be recorded nowhere, so it cannot share the documents of a model there. */
function outsideOf(to: CrossReference, namespaceId: string): string | undefined {
  if (to.space !== undefined) {
    return `which is in contract space "${to.space}"`;
  }
  return to.namespace === namespaceId ? undefined : `which is in namespace "${to.namespace}"`;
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

/** Each way the models of one namespace break the rule that a model is stored in its own collection or inside its owner, beyond those `validateMongoStorage` refuses in every contract. */
function ownershipErrors(contract: MongoContract, namespaceId: string): readonly string[] {
  const models = mongoModelsOf(contract.domain, namespaceId);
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
    for (const variant of Object.values(model.variants ?? {})) {
      const outside = outsideOf(variant, namespaceId);
      if (outside !== undefined) {
        errors.push(
          `Model "${name}" has variant "${variant.model}", ${outside}, but a variant is stored with its base`,
        );
      }
    }
    const baseOutside = model.base && outsideOf(model.base, namespaceId);
    if (model.base !== undefined && baseOutside !== undefined) {
      errors.push(
        `Model "${name}" is a variant of "${model.base.model}", ${baseOutside}, but a variant is stored with its base`,
      );
    }
    for (const [relationName, relation] of Object.entries(model.relations)) {
      const { to } = relation;
      if (!isEmbedRelation(relation)) {
        const target =
          to.space === undefined
            ? entryIn(mongoModelsOf(contract.domain, to.namespace), to.model)
            : undefined;
        if (target !== undefined && target.storage.collection === undefined) {
          errors.push(
            `Relation "${name}.${relationName}" refers to documents of model "${to.model}", which has no collection`,
          );
        }
        continue;
      }
      const target = entryIn(models, to.model);
      const outside = outsideOf(to, namespaceId);
      const problem =
        outside === undefined
          ? target && embedProblem(models, name, model, target, to.model)
          : `${outside}. Use a value object, or join on fields to refer to its documents`;
      if (problem !== undefined) {
        errors.push(`Relation "${name}.${relationName}" embeds model "${to.model}", ${problem}`);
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
  if (collections.every(({ documentShapes }) => documentShapes === undefined)) return [];
  const namespaceIds = Object.keys(contract.domain.namespaces);
  const ownership = namespaceIds.flatMap((namespaceId) => ownershipErrors(contract, namespaceId));
  const errors = [
    ...collections.flatMap(({ name, documentShapes }) =>
      documentShapes === undefined
        ? [`Collection "${name}" has no documentShapes, but other collections of the contract do`]
        : shapeErrors(contract.storage, name, documentShapes),
    ),
    ...ownership,
    ...rootErrors(contract),
  ];
  if (!storedNamesAreComplete || ownership.length > 0) return errors;
  return [...errors, ...namespaceIds.flatMap((namespaceId) => modelErrors(contract, namespaceId))];
}
