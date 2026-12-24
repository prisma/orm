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
  /** The root model shapes of the first validator, each once. */
  readonly before: readonly ValidatorRootShape[];
  /** The root model shapes of the second validator, each once. */
  readonly after: readonly ValidatorRootShape[];
  readonly roots: readonly Paired<ValidatorRootShape>[];
  readonly documents: readonly PairedDocumentShape[];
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
  const roots = pairShapes(rootsBefore, rootsAfter, (root) =>
    likenessText(Object.keys(root.properties), discriminatorFieldsOf(root)),
  );
  return {
    before: [...rootsBefore.values()],
    after: [...rootsAfter.values()],
    roots,
    documents: roots.flatMap(pairDocumentShapes),
  };
}

/** What tells a root model's shape apart in a validator: the stored names of its fields and embedded models, and of its discriminator when it has variants. */
export interface StoredRootModel {
  readonly storedNames: readonly string[];
  readonly discriminator: string | undefined;
}

export function storedRootModelOf(
  model: Pick<
    ContractModel<MongoModelStorage>,
    'fields' | 'relations' | 'storage' | 'discriminator' | 'variants'
  >,
): StoredRootModel {
  const { discriminator, variants } = model;
  return {
    storedNames: [
      ...Object.values(ownStoredNamesOf(model)),
      ...Object.values(ownEmbedStoredNamesOf(model)),
    ],
    discriminator:
      discriminator === undefined || Object.keys(variants ?? {}).length === 0
        ? undefined
        : ownStoredNamesOf(model)[discriminator.field],
  };
}

/**
 * The model each of `shapes` describes, when its fields say so: the only model on a collection with one shape, or the only one with exactly its fields and discriminator, when no other shape has them. `undefined` for a shape that could be another model's.
 */
export function modelsOfShapes<Model extends StoredRootModel>(
  shapes: readonly ValidatorRootShape[],
  models: readonly Model[],
): readonly (Model | undefined)[] {
  if (shapes.length === 1 && models.length === 1) return [models[0]];
  const shapeLikeness = shapes.map((shape) =>
    likenessText(Object.keys(shape.properties), discriminatorFieldsOf(shape)),
  );
  const modelLikeness = models.map(({ storedNames, discriminator }) =>
    likenessText(
      [...new Set([DOCUMENT_ID, ...storedNames])],
      discriminator === undefined ? [] : [discriminator],
    ),
  );
  return shapeLikeness.map((likeness) => {
    const alike = models.filter((_, index) => modelLikeness[index] === likeness);
    const unique =
      alike.length === 1 && shapeLikeness.filter((each) => each === likeness).length === 1;
    return unique ? alike[0] : undefined;
  });
}
