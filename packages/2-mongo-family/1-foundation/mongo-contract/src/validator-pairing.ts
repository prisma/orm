import type { ContractModel } from '@internal/contract/types';
import type { NonExhaustive } from '@internal/utils/types';
import { canonicalize } from './canonicalize';
import type { MongoModelStorage } from './contract-types';
import { DOCUMENT_ID, ownEmbedStoredNamesOf, ownStoredNamesOf } from './stored-names';
import {
  documentShapesOfRoot,
  type ValidatorDocumentShape,
  type ValidatorRootShape,
  type ValidatorShape,
  validatorRootShapesOf,
} from './validator-shapes';

/** A validator's `$jsonSchema` as text that is the same for every order of its `oneOf` and `anyOf` branches, which means nothing to MongoDB. */
function schemaText(schema: unknown): string {
  if (Array.isArray(schema)) return `[${schema.map(schemaText).join(',')}]`;
  if (typeof schema !== 'object' || schema === null) return canonicalize(schema);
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
  return JSON.stringify([[...fieldNames].sort(), discriminators]);
}

function discriminatorFieldsOf(root: ValidatorRootShape): readonly string[] {
  const fields = documentShapesOfRoot(root).flatMap(({ discriminator }) =>
    discriminator === undefined ? [] : [discriminator.field],
  );
  return [...new Set(fields)].sort();
}

function rootLikeness(root: ValidatorRootShape): string {
  return likenessText(Object.keys(root.properties), discriminatorFieldsOf(root));
}

function distinct<Shape>(
  shapes: readonly Shape[],
  textOf: (shape: Shape) => string,
): ReadonlyMap<string, Shape> {
  const found = new Map<string, Shape>();
  for (const shape of shapes) {
    const text = textOf(shape);
    if (!found.has(text)) found.set(text, shape);
  }
  return found;
}

interface Paired<Shape> {
  readonly before: Shape;
  readonly after: Shape;
}

/**
 * Pairs shapes by what they say: the only shape on each side, equal shapes, and then two shapes left over that alone have the same `likeness`. `textOf` is the whole of a shape.
 */
function pairShapes<Shape>(
  before: ReadonlyMap<string, Shape>,
  after: ReadonlyMap<string, Shape>,
  likenessOf: (shape: Shape) => string,
): readonly Paired<Shape>[] {
  const [onlyBefore, ...othersBefore] = before.values();
  const [onlyAfter, ...othersAfter] = after.values();
  if (onlyBefore === undefined || onlyAfter === undefined) return [];
  if (othersBefore.length === 0 && othersAfter.length === 0) {
    return [{ before: onlyBefore, after: onlyAfter }];
  }
  const leftBefore = [...before].filter(([text]) => !after.has(text)).map(([, shape]) => shape);
  const leftAfter = [...after].filter(([text]) => !before.has(text)).map(([, shape]) => shape);
  const alike = (shapes: readonly Shape[], likeness: string) =>
    shapes.filter((shape) => likenessOf(shape) === likeness);
  return [...after].flatMap(([text, shape]): Paired<Shape>[] => {
    const equal = before.get(text);
    if (equal !== undefined) return [{ before: equal, after: shape }];
    const likeness = likenessOf(shape);
    const [counterpart, ...others] = alike(leftBefore, likeness);
    return counterpart === undefined || others.length > 0 || alike(leftAfter, likeness).length > 1
      ? []
      : [{ before: counterpart, after: shape }];
  });
}

/**
 * One kind of document as two validators describe it. `matchedBy` is `kind` when both describe it as the same root model or the same variant, `root` when a variant is new and its root model had none, and `discriminatorValue` when a variant keeps its value and the discriminator field changes.
 */
export interface PairedDocumentShape extends Paired<ValidatorDocumentShape> {
  readonly matchedBy: NonExhaustive<'kind' | 'root' | 'discriminatorValue'>;
}

/** Which shapes of two validators of one collection describe the same documents. */
export interface ValidatorPairing {
  /** The root model shapes of the second validator, each once. */
  readonly after: readonly ValidatorRootShape[];
  readonly roots: readonly Paired<ValidatorRootShape>[];
  readonly documents: readonly PairedDocumentShape[];
  /** The kinds of document of the first validator whose root model pairs with none of the second's. */
  readonly unpaired: readonly ValidatorDocumentShape[];
}

function pairDocumentShapes({
  before,
  after,
}: Paired<ValidatorRootShape>): readonly PairedDocumentShape[] {
  const shapesBefore = documentShapesOfRoot(before);
  const unnamed = (shapes: readonly ValidatorDocumentShape[]) =>
    distinct(
      shapes.filter(({ discriminator }) => discriminator === undefined),
      shapeText,
    );
  const sameUnnamed =
    (before.variants.length === 0) === (after.variants.length === 0)
      ? pairShapes(unnamed(shapesBefore), unnamed(documentShapesOfRoot(after)), ({ properties }) =>
          likenessText(Object.keys(properties), []),
        )
      : [];
  return documentShapesOfRoot(after).flatMap((shape): PairedDocumentShape[] => {
    const { discriminator } = shape;
    if (discriminator === undefined) {
      const text = shapeText(shape);
      return sameUnnamed
        .filter((pair) => shapeText(pair.after) === text)
        .map((pair) => ({ ...pair, after: shape, matchedBy: 'kind' }));
    }
    if (before.variants.length === 0) {
      return shapesBefore.map((root) => ({ before: root, after: shape, matchedBy: 'root' }));
    }
    const value = canonicalize(discriminator.value);
    const sameValue = shapesBefore.filter(
      (each) =>
        each.discriminator !== undefined && canonicalize(each.discriminator.value) === value,
    );
    const sameKind = sameValue.find((each) => each.discriminator?.field === discriminator.field);
    if (sameKind !== undefined) return [{ before: sameKind, after: shape, matchedBy: 'kind' }];
    const [byValue] = sameValue;
    return byValue === undefined
      ? []
      : [{ before: byValue, after: shape, matchedBy: 'discriminatorValue' }];
  });
}

/**
 * Pairs the kinds of document two validators of one collection describe, given each validator's `$jsonSchema`. A validator names no model, so root models pair by their shapes: equal shapes pair, and so does the only shape on each side. Two others pair when they alone have the same field names and the same discriminator field. A shape that does not pair may describe another model's documents, so nothing can be said about how its fields changed.
 */
export function pairValidators(before: unknown, after: unknown): ValidatorPairing {
  const rootsBefore = distinct(validatorRootShapesOf(before), rootText);
  const rootsAfter = distinct(validatorRootShapesOf(after), rootText);
  const roots = pairShapes(rootsBefore, rootsAfter, rootLikeness);
  return {
    after: [...rootsAfter.values()],
    roots,
    documents: roots.flatMap(pairDocumentShapes),
    unpaired: [...rootsBefore.values()]
      .filter((root) => !roots.some(({ before: paired }) => paired === root))
      .flatMap(documentShapesOfRoot),
  };
}

/** A model as far as its shape in a validator tells it apart from others. */
export type StoredRootModel = Pick<
  ContractModel<MongoModelStorage>,
  'fields' | 'relations' | 'storage' | 'discriminator' | 'variants'
>;

function modelLikeness(model: StoredRootModel): string {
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
 * The name of the root model each of `shapes` describes, when its fields say so: the only model on a collection with one shape, or the only one with exactly its stored fields and discriminator, when no other shape has them. `undefined` for a shape that could be another model's.
 */
export function modelsOfShapes(
  shapes: readonly ValidatorRootShape[],
  rootModels: Readonly<Record<string, StoredRootModel>>,
): readonly (string | undefined)[] {
  const names = Object.keys(rootModels);
  if (shapes.length === 1 && names.length === 1) return names;
  const ofShapes = shapes.map(rootLikeness);
  const ofModels = Object.entries(rootModels).map(
    ([name, model]) => [name, modelLikeness(model)] as const,
  );
  return ofShapes.map((likeness) => {
    const [found, ...others] = ofModels.filter(([, each]) => each === likeness);
    const isOnlyShape = ofShapes.filter((each) => each === likeness).length === 1;
    return found !== undefined && others.length === 0 && isOnlyShape ? found[0] : undefined;
  });
}
