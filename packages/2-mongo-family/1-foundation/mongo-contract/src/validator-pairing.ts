import type { ContractModel } from '@internal/contract/types';
import { bsonScalarKey } from '@internal/mongo-value/bson-scalar-key';
import type { NonExhaustive } from '@internal/utils/types';
import { canonicalize } from './canonicalize';
import { collectionRootModelsOf } from './collection-root-models';
import type { MongoModelStorage } from './contract-types';
import { DOCUMENT_ID, ownEmbedStoredNamesOf, ownStoredNamesOf } from './stored-names';
import type {
  ParsedValidator,
  ValidatorDocumentShape,
  ValidatorRootShape,
  ValidatorShape,
} from './validator-shapes';

/** A validator's `$jsonSchema` as text that is the same for every order of its `oneOf` and `anyOf` branches, which means nothing to MongoDB. */
function schemaText(schema: unknown): string {
  if (Array.isArray(schema)) return `[${schema.map(schemaText).join(',')}]`;
  if (typeof schema !== 'object' || schema === null || bsonScalarKey(schema) !== undefined) {
    return canonicalize(schema);
  }
  const entries = Object.entries(schema)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([keyword, value]) => `${JSON.stringify(keyword)}:${keywordText(keyword, value)}`);
  return `{${entries.join(',')}}`;
}

function keywordText(keyword: string, value: unknown): string {
  if (!Array.isArray(value)) return schemaText(value);
  if (keyword === 'oneOf' || keyword === 'anyOf') return sortedText(value.map(schemaText));
  return keyword === 'enum' ? canonicalize(value) : schemaText(value);
}

function sortedText(texts: readonly string[]): string {
  return `[${[...texts].sort().join(',')}]`;
}

/** Whether two validators' `$jsonSchema`, or two schemas inside them, say the same, whatever the order of their `oneOf` and `anyOf` branches. */
export function isSameValidatorSchema(a: unknown, b: unknown): boolean {
  return schemaText(a) === schemaText(b);
}

function shapeText({ properties, required, closed }: ValidatorShape): string {
  return `{"closed":${closed},"properties":${schemaText(properties)},"required":${sortedText(required)}}`;
}

function rootText(root: ValidatorRootShape): string {
  return `[${shapeText(root)},${sortedText(root.variants.map(shapeText))}]`;
}

function likenessText(fieldNames: readonly string[], discriminators: readonly string[]): string {
  return JSON.stringify([[...fieldNames].sort(), [...new Set(discriminators)].sort()]);
}

function kindsOf(
  { documentShapes }: ParsedValidator,
  root: ValidatorRootShape,
): readonly ValidatorDocumentShape[] {
  return documentShapes.filter((shape) => shape.root === root);
}

function rootLikeness(validator: ParsedValidator, root: ValidatorRootShape): string {
  const discriminators = kindsOf(validator, root).flatMap(({ discriminator }) =>
    discriminator === undefined ? [] : [discriminator.field],
  );
  return likenessText(Object.keys(root.properties), discriminators);
}

/** A shape with the text of all it says and the text of what it shares with a shape whose fields changed. */
interface Candidate<Shape> {
  readonly shape: Shape;
  readonly text: string;
  readonly likeness: string;
}

function distinctByText<Shape>(
  candidates: readonly Candidate<Shape>[],
): readonly Candidate<Shape>[] {
  return candidates.filter(
    ({ text }, index) => candidates.findIndex((each) => each.text === text) === index,
  );
}

/**
 * The shape of `before` that each shape of `after` describes too, by what they say: the only one on each side, an equal one, or the one left over that alone has the same likeness.
 */
function counterparts<Shape>(
  before: readonly Candidate<Shape>[],
  after: readonly Candidate<Shape>[],
): readonly (Shape | undefined)[] {
  const was = distinctByText(before);
  const is = distinctByText(after);
  const [onlyBefore] = was;
  if (was.length === 1 && is.length === 1) return after.map(() => onlyBefore?.shape);
  const leftBefore = was.filter(({ text }) => !is.some((each) => each.text === text));
  const leftAfter = is.filter(({ text }) => !was.some((each) => each.text === text));
  return after.map(({ text, likeness }) => {
    const equal = was.find((each) => each.text === text);
    if (equal !== undefined) return equal.shape;
    const [alike, ...others] = leftBefore.filter((each) => each.likeness === likeness);
    const isOnlyOne = leftAfter.filter((each) => each.likeness === likeness).length === 1;
    return others.length === 0 && isOnlyOne ? alike?.shape : undefined;
  });
}

/** Two shapes, one of each validator, that describe the same documents. */
export interface PairedShapes<Shape> {
  readonly before: Shape;
  readonly after: Shape;
}

/**
 * One kind of document as two validators describe it. `matchedBy` is `kind` when both describe it as the same root model or the same variant, `root` when a variant is new and its root model had none, and `discriminatorValue` when a variant keeps its value and the discriminator field changes.
 */
export interface PairedDocumentShape extends PairedShapes<ValidatorDocumentShape> {
  readonly matchedBy: NonExhaustive<'kind' | 'root' | 'discriminatorValue'>;
}

/** Which shapes of two validators of one collection describe the same documents. */
export interface ValidatorPairing {
  /** The root models found in both validators. */
  readonly rootShapes: readonly PairedShapes<ValidatorRootShape>[];
  /** The kinds of document found in both validators. */
  readonly documentShapes: readonly PairedDocumentShape[];
  /**
   * The kinds of document of the first validator not found in the second: documents of a model or a variant that may be gone. A variant is not among them when its root model has no variants any more, since the root model then describes its documents.
   */
  readonly unpairedBefore: readonly ValidatorDocumentShape[];
  /** The kinds of document of the second validator not found in the first, with the same exception. */
  readonly unpairedAfter: readonly ValidatorDocumentShape[];
}

function pairKinds(
  before: readonly ValidatorDocumentShape[],
  after: readonly ValidatorDocumentShape[],
): readonly PairedDocumentShape[] {
  const hadVariants = before.some(({ root }) => root.variants.length > 0);
  const unnamed = (shapes: readonly ValidatorDocumentShape[]) =>
    shapes
      .filter(({ discriminator }) => discriminator === undefined)
      .map((shape) => ({
        shape,
        text: shapeText(shape),
        likeness: likenessText(Object.keys(shape.properties), []),
      }));
  const unnamedAfter = unnamed(after);
  const ofUnnamed = counterparts(unnamed(before), unnamedAfter);
  return after.flatMap((shape): PairedDocumentShape[] => {
    const { discriminator, root } = shape;
    if (discriminator === undefined) {
      const found =
        hadVariants === root.variants.length > 0
          ? ofUnnamed[unnamedAfter.findIndex((each) => each.shape === shape)]
          : undefined;
      return found === undefined ? [] : [{ before: found, after: shape, matchedBy: 'kind' }];
    }
    if (!hadVariants)
      return before.map((each) => ({ before: each, after: shape, matchedBy: 'root' }));
    const value = canonicalize(discriminator.value);
    const sameValue = before.filter(
      (each) =>
        each.discriminator !== undefined && canonicalize(each.discriminator.value) === value,
    );
    const sameKind = sameValue.find((each) => each.discriminator?.field === discriminator.field);
    if (sameKind !== undefined) return [{ before: sameKind, after: shape, matchedBy: 'kind' }];
    const [byValue, ...others] = sameValue;
    return byValue === undefined || others.length > 0
      ? []
      : [{ before: byValue, after: shape, matchedBy: 'discriminatorValue' }];
  });
}

/**
 * Pairs the kinds of document two validators of one collection describe. A validator names no model, so root models pair by their shapes: equal shapes pair, and so does the only shape on each side. Two others pair when they alone have the same field names and the same discriminator field. A shape that does not pair may describe another model's documents, so nothing can be said about how its fields changed. When the collection had no validator, nothing pairs.
 */
export function pairValidators(before: ParsedValidator, after: ParsedValidator): ValidatorPairing {
  const candidates = (validator: ParsedValidator) =>
    validator.rootShapes.map((shape) => ({
      shape,
      text: rootText(shape),
      likeness: rootLikeness(validator, shape),
    }));
  const found = counterparts(candidates(before), candidates(after));
  const rootShapes = after.rootShapes.flatMap((root, index) => {
    const counterpart = found[index];
    return counterpart === undefined ? [] : [{ before: counterpart, after: root }];
  });
  const documentShapes = rootShapes.flatMap((pair) =>
    pairKinds(kindsOf(before, pair.before), kindsOf(after, pair.after)),
  );
  const kindText = (shape: ValidatorDocumentShape) => `${rootText(shape.root)}${shapeText(shape)}`;
  const pairedBefore = new Set(documentShapes.map((pair) => kindText(pair.before)));
  const pairedAfter = new Set(documentShapes.map((pair) => pair.after));
  const withoutVariants = rootShapes.filter((pair) => pair.after.variants.length === 0);
  const rootsWithoutVariants = new Set(
    withoutVariants.flatMap((pair) => [rootText(pair.before), rootText(pair.after)]),
  );
  return {
    rootShapes,
    documentShapes,
    unpairedBefore: before.documentShapes.filter(
      (shape) =>
        !pairedBefore.has(kindText(shape)) && !rootsWithoutVariants.has(rootText(shape.root)),
    ),
    unpairedAfter: after.documentShapes.filter(
      (shape) => !pairedAfter.has(shape) && !rootsWithoutVariants.has(rootText(shape.root)),
    ),
  };
}

function modelLikeness(model: ContractModel<MongoModelStorage>): string {
  const storedNames = ownStoredNamesOf(model);
  const discriminator =
    model.discriminator === undefined || Object.keys(model.variants ?? {}).length === 0
      ? undefined
      : storedNames[model.discriminator.field];
  const names = [
    DOCUMENT_ID,
    ...Object.values(storedNames),
    ...Object.values(ownEmbedStoredNamesOf(model)),
  ];
  return likenessText([...new Set(names)], discriminator === undefined ? [] : [discriminator]);
}

/**
 * The name of the root model each root shape of `collection`'s validator describes, when its fields say so: the only root model of a collection with one shape, or the only one with exactly its stored fields and discriminator, when no other shape has them. A shape that could be another model's is absent.
 */
export function modelsOfShapes(
  validator: ParsedValidator,
  models: Readonly<Record<string, ContractModel<MongoModelStorage>>>,
  collection: string,
): ReadonlyMap<ValidatorRootShape, string> {
  const rootNames = new Map(Object.entries(collectionRootModelsOf(models))).get(collection) ?? [];
  const [onlyName, ...otherNames] = rootNames;
  const [onlyShape, ...otherShapes] = validator.rootShapes;
  if (onlyShape === undefined || onlyName === undefined) return new Map();
  if (otherShapes.length === 0 && otherNames.length === 0) return new Map([[onlyShape, onlyName]]);
  const ofShapes = validator.rootShapes.map((shape) => rootLikeness(validator, shape));
  const ofModels = rootNames.flatMap((name) => {
    const model = models[name];
    return model === undefined ? [] : [{ name, likeness: modelLikeness(model) }];
  });
  return new Map(
    validator.rootShapes.flatMap((shape, index) => {
      const [found, ...others] = ofModels.filter(({ likeness }) => likeness === ofShapes[index]);
      const isOnlyShape = ofShapes.filter((each) => each === ofShapes[index]).length === 1;
      return found !== undefined && others.length === 0 && isOnlyShape
        ? [[shape, found.name] as const]
        : [];
    }),
  );
}
