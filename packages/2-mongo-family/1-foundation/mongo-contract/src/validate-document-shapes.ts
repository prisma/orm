import type { ContractModel, CrossReference } from '@internal/contract/types';
import { valueObjectAt } from '@internal/contract/types';
import {
  declaredDocumentShapeOf,
  type MongoDocumentField,
  type MongoDocumentFields,
  type MongoDocumentShape,
  withoutRestatedFields,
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
  ownEmbedStoredNamesOf,
  ownStoredNamesOf,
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

const NONE: ReadonlySet<string> = new Set();

/**
 * The stored names under which `stored` and `declared` differ: one of them lacks the field, or it has another type, nullability or list setting. An embedded model has no variants, so one that `stored` gives variants differs. `unmapped` are the names that `stored` holds beside `declared`, of any type.
 */
function* differingFields(
  declared: MongoDocumentFields,
  stored: MongoDocumentFields,
  unmapped: ReadonlySet<string> = NONE,
): Generator<string> {
  for (const [name, field] of Object.entries(declared)) {
    if (unmapped.has(name)) continue;
    const held = entryIn(stored, name);
    if (held === undefined) {
      yield name;
    } else if (field.type.kind !== 'document' || held.type.kind !== 'document') {
      if (!isSameField(field, held)) yield name;
    } else if (
      held.type.discriminator === undefined &&
      held.type.variants === undefined &&
      isSameStoredField({ ...field, type: held.type }, held)
    ) {
      for (const nested of differingFields(field.type.fields, held.type.fields)) {
        yield `${name}.${nested}`;
      }
    } else {
      yield name;
    }
  }
  for (const name of unmapped) {
    if (!Object.hasOwn(stored, name)) yield name;
  }
  for (const name of Object.keys(stored)) {
    if (!Object.hasOwn(declared, name) && !unmapped.has(name)) yield name;
  }
}

/** The documents of a root model: what its fields and embedded models declare, and the names it and its variants store unmapped, a variant's by its discriminator value. */
interface ModelDocuments {
  readonly declared: MongoDocumentShape;
  readonly unmapped: ReadonlySet<string>;
  readonly unmappedOfVariants: ReadonlyMap<string, ReadonlySet<string>>;
}

/** Undefined for a model embedded inside itself, which the ownership rule refuses. */
function documentsOf(models: Models, name: string): ModelDocuments | undefined {
  const declared = declaredDocumentShapeOf(models, name);
  if (!declared.ok) return undefined;
  const unmappedOf = (model: string) =>
    new Set(entryIn(models, model)?.storage.unmappedFields ?? []);
  return {
    declared: withoutRestatedFields(declared.value),
    unmapped: unmappedOf(name),
    unmappedOfVariants: new Map(
      Object.entries(entryIn(models, name)?.variants ?? {}).map(([value, { model }]) => [
        value,
        unmappedOf(model),
      ]),
    ),
  };
}

/** Where the entry `stored` is not exactly the documents of a root model. */
function* differencesFrom(
  { declared, unmapped, unmappedOfVariants }: ModelDocuments,
  stored: MongoDocumentShape,
): Generator<string> {
  if (declared.discriminator !== stored.discriminator) yield 'its discriminator';
  for (const name of differingFields(declared.fields, stored.fields, unmapped)) {
    yield `field "${name}"`;
  }
  if (declared.discriminator !== stored.discriminator) return;
  const [ofModel, ofEntry] = [declared.variants ?? {}, stored.variants ?? {}];
  for (const value of new Set([...Object.keys(ofModel), ...Object.keys(ofEntry)])) {
    const [variant, held] = [entryIn(ofModel, value), entryIn(ofEntry, value)];
    if (variant === undefined || held === undefined) {
      yield `variant "${value}"`;
      continue;
    }
    for (const name of differingFields(
      variant.fields,
      held.fields,
      unmappedOfVariants.get(value),
    )) {
      yield `field "${name}" of variant "${value}"`;
    }
  }
}

function isEntryOf(stored: MongoDocumentShape, documents: ModelDocuments): boolean {
  return differencesFrom(documents, stored).next().done === true;
}

/** Each root model whose documents are no entry of its collection. When every one has its entry, each entry that is no model's. */
function entryErrors(
  models: Models,
  collection: string,
  names: readonly string[],
  shapes: DocumentShapes,
): readonly string[] {
  const documents = names.map((name) => ({ name, documents: documentsOf(models, name) }));
  const ownEntries = new Set<MongoDocumentShape>();
  const errors = documents.flatMap(({ name, documents }) => {
    if (documents === undefined) return [];
    const own = shapes.find((shape) => isEntryOf(shape, documents));
    if (own !== undefined) {
      ownEntries.add(own);
      return [];
    }
    const [closest] = shapes
      .map((shape) => [...differencesFrom(documents, shape)])
      .sort((a, b) => a.length - b.length);
    const why = closest === undefined ? '' : `; the closest one differs in ${closest.join(', ')}`;
    return [
      `Collection "${collection}" has no entry in documentShapes with exactly the fields that model "${name}" maps and those its unmappedFields list${why}`,
    ];
  });
  if (errors.length > 0) return errors;
  return shapes.flatMap((shape, index) =>
    ownEntries.has(shape) ||
    documents.some(({ documents }) => documents !== undefined && isEntryOf(shape, documents))
      ? []
      : [`Collection "${collection}" documentShapes[${index}] is the documents of no model`],
  );
}

/** Each way the entries of the collections of namespace `namespaceId` do not match its models. */
function modelErrors(contract: MongoContract, namespaceId: string): readonly string[] {
  const models = mongoModelsOf(contract.domain, namespaceId);
  const own = entryIn(contract.storage.namespaces, namespaceId);
  const rootModels = collectionRootModelsOf(models);
  const elsewhere = Object.entries(rootModels).flatMap(([collection, names]) => {
    if (entryIn(own?.entries.collection, collection) !== undefined) return [];
    const other = Object.entries(contract.storage.namespaces).find(
      ([, { entries }]) => entryIn(entries.collection, collection) !== undefined,
    )?.[0];
    return other === undefined
      ? []
      : names.map(
          (name) =>
            `Model "${name}" is in namespace "${namespaceId}", but its collection "${collection}" is in namespace "${other}"`,
        );
  });
  return [
    ...elsewhere,
    ...Object.entries(own?.entries.collection ?? {}).flatMap(([collection, { documentShapes }]) =>
      documentShapes === undefined
        ? []
        : entryErrors(models, collection, entryIn(rootModels, collection) ?? [], documentShapes),
    ),
  ];
}

/** Each name in a model's `unmappedFields` that cannot be there. */
function unmappedFieldErrors(contract: MongoContract, namespaceId: string): readonly string[] {
  const models = mongoModelsOf(contract.domain, namespaceId);
  const mappedBy = (model: ContractModel<MongoModelStorage> | undefined) =>
    model === undefined
      ? []
      : [...Object.values(ownStoredNamesOf(model)), ...Object.values(ownEmbedStoredNamesOf(model))];
  return Object.entries(models).flatMap(([name, model]) => {
    const base = model.base && entryIn(models, model.base.model);
    const ofBase = new Set(base?.storage.unmappedFields ?? []);
    const mapped = new Set([...mappedBy(model), ...mappedBy(base)]);
    const listed = model.storage.unmappedFields ?? [];
    const errors = mappedBy(model)
      .filter((storedName) => ofBase.has(storedName))
      .map(
        (storedName) =>
          `Model "${name}" maps "${storedName}", which its base "${model.base?.model}" lists in unmappedFields`,
      );
    if (listed.length === 0) return errors;
    if (model.base === undefined && model.storage.collection === undefined) {
      return [
        ...errors,
        `Model "${name}" has unmappedFields, but it has no collection and no base`,
      ];
    }
    return [
      ...errors,
      ...listed.flatMap((storedName) => {
        const unsupported = unsupportedStoredNameReason(storedName);
        const why = mapped.has(storedName)
          ? 'which a field or embedded model of it or its base is stored under'
          : ofBase.has(storedName)
            ? `which its base "${model.base?.model}" lists too`
            : unsupported === undefined
              ? undefined
              : 'which JavaScript reads as the prototype of an object rather than as a key';
        return why === undefined
          ? []
          : [`Model "${name}" lists "${storedName}" in unmappedFields, ${why}`];
      }),
    ];
  });
}

/** Each model that has `unmappedFields` in a contract that records no `documentShapes`, which give their types. */
function unmappedFieldsAlone(contract: MongoContract): readonly string[] {
  return Object.keys(contract.domain.namespaces).flatMap((namespaceId) =>
    Object.entries(mongoModelsOf(contract.domain, namespaceId)).flatMap(([name, { storage }]) =>
      storage.unmappedFields === undefined
        ? []
        : [`Model "${name}" has unmappedFields, but the contract has no documentShapes`],
    ),
  );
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
  if (collections.every(({ documentShapes }) => documentShapes === undefined)) {
    return unmappedFieldsAlone(contract);
  }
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
  const unmapped = namespaceIds.flatMap((namespaceId) =>
    unmappedFieldErrors(contract, namespaceId),
  );
  if (unmapped.length > 0) return [...errors, ...unmapped];
  const withStorage = new Set([...namespaceIds, ...Object.keys(contract.storage.namespaces)]);
  return [
    ...errors,
    ...[...withStorage].flatMap((namespaceId) => modelErrors(contract, namespaceId)),
  ];
}
