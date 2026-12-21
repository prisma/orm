import { asNamespaceId, type Contract, type ContractWithDomain } from '@internal/contract/types';
import {
  describeMigrationStatement,
  fieldStatementText,
  type ModelCoordinate,
  modelDisplayName,
  type ResolvedMigrationStatement,
  type ResolvedModelRenameStatement,
  type ResolvedRenameStatement,
  type ResolvedVariantConvertStatement,
} from '@internal/framework-components/control';
import {
  canonicalize,
  collectionOfModel,
  embeddingModelOf,
  type MongoContract,
  otherModelsReached,
  ownStoredNameOf,
  selectedVariantOf,
  variantFilter,
} from '@internal/mongo-contract';
import type { MongoSchemaIR } from '@internal/mongo-schema-ir';
import { notOk, ok, type Result } from '@internal/utils/result';
import { collectionControlPolicy } from './mongo-control-policy';
import { discriminatorRenameOf } from './mongo-discriminator-renames';
import { type DocumentMove, documentMoveOf, type MovingModel } from './mongo-document-moves';
import { documentCollectionOf, modelCoordinates, sameModel } from './mongo-model-coordinates';
import {
  capitalized,
  changeInContractSource,
  documentMovesText,
  joinedList,
  modelNamesText,
  thenEmit,
  twoContractChangesText,
} from './mongo-plan-text';
import type { MongoPlannerConflict } from './mongo-planner-conflict';
import {
  SEPARATE_THE_MODELS,
  sharedCollectionWhy,
  TIME_SERIES_UPDATES,
} from './mongo-rewrite-refusals';
import {
  destinationKeepsModel,
  destinationModelOf,
  type ModelMatchInput,
  modelAt,
  movingModelOf,
  sharesCollectionInDestination,
} from './mongo-statement-planning';
import { type FieldRename, type ModelRename, renameRefused } from './mongo-storage-renames';
import { DeleteDocumentsCall, ReplaceStoredValueCall } from './op-factory-call';

type VariantStatement = ResolvedModelRenameStatement | ResolvedVariantConvertStatement;

/**
 * A rewrite of the documents of one variant of the origin, in its base's collection: its
 * discriminator value `from` becomes `to`, or, with no `to`, its documents are deleted.
 */
export interface VariantDocumentRewrite<
  Call extends ReplaceStoredValueCall | DeleteDocumentsCall =
    | ReplaceStoredValueCall
    | DeleteDocumentsCall,
> {
  readonly call: Call;
  /** The variant, as the origin contract names it. */
  readonly model: ModelCoordinate;
  readonly collection: string;
  /** The stored name of the discriminator. */
  readonly field: string;
  readonly from: string;
  readonly to: string | undefined;
  /** The rename or convert statement the rewrite carries out, if any. */
  readonly statement: VariantStatement | undefined;
}

/** The variant rewrites of a plan: deletes, run before replacements so that later rewrites read fewer documents, and replacements. */
export interface VariantDocumentRewrites {
  readonly deletes: readonly VariantDocumentRewrite<DeleteDocumentsCall>[];
  readonly replacements: readonly VariantDocumentRewrite<ReplaceStoredValueCall>[];
}

export interface VariantInput {
  readonly statements: readonly ResolvedMigrationStatement[];
  readonly fromContract: Contract | null;
  readonly contract: MongoContract;
  /** The schema the plan starts from, with each renamed collection under its new name. */
  readonly schema: MongoSchemaIR;
  /** The plan's collection renames. */
  readonly collectionRenames: readonly { readonly from: string; readonly to: string }[];
  /** The collections the destination keeps. */
  readonly keptCollections: ReadonlySet<string>;
  readonly collectionAfterRenames: (collection: string) => string;
  /** The plan's model renames, which pair origin models with destination models. */
  readonly models: readonly ModelRename[];
  /** The plan's replacements of enum values, one of which may already move a variant's discriminator value. */
  readonly enumReplacements: readonly ReplaceStoredValueCall[];
  /** The plan's field renames, those of its statements and those no statement asks for. */
  readonly fieldRenames: readonly FieldRename[];
  /** The calls of the plan's field renames, as stored. */
  readonly fieldRenameCalls: readonly {
    readonly collection: string;
    readonly from: string;
    readonly to: string;
  }[];
}

interface VariantChange extends Omit<VariantDocumentRewrite, 'call'> {
  /** The model of the destination the variant is, if any. */
  readonly destination: ModelCoordinate | undefined;
  /** The stored name of the discriminator in the origin. */
  readonly originField: string;
  /** The enum value replacement that already moves the value, when the discriminator is an enum. */
  readonly byEnum: ReplaceStoredValueCall | undefined;
}

function statementOf(
  origin: ModelCoordinate,
  destination: ModelCoordinate,
  statements: readonly ResolvedMigrationStatement[],
): VariantStatement | undefined {
  return statements.find(
    (statement): statement is VariantStatement =>
      statement.entity === 'model' &&
      ((statement.kind === 'rename' && sameModel(statement.from, origin)) ||
        (statement.kind === 'convert' && sameModel(statement.model, destination))),
  );
}

/** The model of the destination a model of the origin is, as the statements and field changes find it: a variant renamed without a statement that keeps its collection and value is the same documents. */
function destinationOf(
  origin: ModelCoordinate,
  fromContract: ContractWithDomain,
  input: VariantInput,
): ModelCoordinate | undefined {
  return destinationModelOf(origin, matchInputOf(fromContract, input));
}

function matchInputOf(fromContract: ContractWithDomain, input: VariantInput): ModelMatchInput {
  return {
    statements: input.statements.filter(
      (statement): statement is ResolvedRenameStatement => statement.kind === 'rename',
    ),
    fromContract,
    contract: input.contract,
    models: input.models,
    fieldRenames: input.fieldRenames,
    collectionAfterRenames: input.collectionAfterRenames,
  };
}

function baseOf(contract: ContractWithDomain, model: ModelCoordinate): ModelCoordinate | undefined {
  const base = modelAt(contract, model)?.base;
  return base === undefined
    ? undefined
    : { namespaceId: asNamespaceId(base.namespace), model: base.model };
}

/** The destination's base of a variant of the origin: the base of the model it is, else the model its origin base is. */
function destinationBaseOf(
  origin: ModelCoordinate,
  destination: ModelCoordinate | undefined,
  fromContract: ContractWithDomain,
  input: VariantInput,
): ModelCoordinate | undefined {
  const originBase = baseOf(fromContract, origin);
  return (
    (destination === undefined ? undefined : baseOf(input.contract, destination)) ??
    (originBase === undefined ? undefined : destinationOf(originBase, fromContract, input))
  );
}

/** The stored name of the discriminator of the destination's base, when it still has one, as SQL finds the column. */
function destinationDiscriminator(
  origin: ModelCoordinate,
  destination: ModelCoordinate | undefined,
  fromContract: ContractWithDomain,
  input: VariantInput,
): string | undefined {
  const base = destinationBaseOf(origin, destination, fromContract, input);
  const model = base === undefined ? undefined : modelAt(input.contract, base);
  const field = model?.discriminator?.field;
  return model === undefined || field === undefined ? undefined : ownStoredNameOf(model, field);
}

/** The enum value replacement that rewrites `from` to `to` in the discriminator field itself. */
function enumReplacementOf(
  input: VariantInput,
  at: { readonly collection: string; readonly field: string },
  from: string,
  to: string,
): ReplaceStoredValueCall | undefined {
  return input.enumReplacements.find(
    ({ options }) =>
      options.collection === at.collection &&
      options.field === at.field &&
      options.path === undefined &&
      options.filter === undefined &&
      options.from === from &&
      canonicalize(options.to) === canonicalize({ $literal: to }),
  );
}

/** What changes for the documents of one variant of the origin, if anything does. */
function changeOf(
  origin: ModelCoordinate,
  fromContract: ContractWithDomain,
  input: VariantInput,
): VariantChange | undefined {
  if (embeddingModelOf(fromContract.domain, origin) !== undefined) return undefined;
  const before = selectedVariantOf(fromContract.domain, origin);
  const originCollection = collectionOfModel(fromContract.domain, origin);
  if (before === undefined || originCollection === undefined) return undefined;
  const collection = input.collectionAfterRenames(originCollection);
  if (!input.keptCollections.has(collection)) return undefined;
  const destination = destinationOf(origin, fromContract, input);
  const after =
    destination === undefined ? undefined : selectedVariantOf(input.contract.domain, destination);
  if (destination !== undefined && after === undefined) return undefined;
  const field = destinationDiscriminator(origin, destination, fromContract, input);
  if (field === undefined) return undefined;
  const from = String(before.value);
  const to = after === undefined ? undefined : String(after.value);
  if (to === from) return undefined;
  const statement =
    destination === undefined ? undefined : statementOf(origin, destination, input.statements);
  const byEnum =
    to === undefined ? undefined : enumReplacementOf(input, { collection, field }, from, to);
  return {
    model: origin,
    destination,
    collection,
    field,
    originField: before.field,
    from,
    to: statement === undefined && byEnum === undefined ? undefined : to,
    statement,
    byEnum,
  };
}

function quoted(value: string): string {
  return JSON.stringify(value);
}

function variantText(model: ModelCoordinate): string {
  return `variant ${quoted(modelDisplayName(model))}`;
}

function changeLabel(change: VariantChange, input: VariantInput, fromContract: ContractWithDomain) {
  if (change.statement !== undefined) {
    return `Cannot ${describeMigrationStatement(change.statement, fromContract, input.contract)}`;
  }
  return change.to === undefined
    ? `Cannot delete the documents of ${variantText(change.model)}`
    : `Cannot replace the discriminator value ${quoted(change.from)} of ${variantText(change.model)}`;
}

function refusedChange(
  change: VariantChange,
  label: string,
  reason: string,
  why: string,
): MongoPlannerConflict {
  return renameRefused(change.statement, `${label}: ${reason}`, why);
}

/** How to change discriminator values that one migration cannot change safely. */
export const VARIANT_TWO_STEPS = twoContractChangesText(
  'delete the variants, or move their values to discriminator values no variant uses',
  'change the values to their final ones',
);

/** Why a change cannot be planned in its collection: a time-series collection, or, for a statement, one whose control policy is not `managed`. */
function collectionRefusal(
  change: VariantChange,
  input: VariantInput,
  fromContract: Contract,
): MongoPlannerConflict | undefined {
  const label = changeLabel(change, input, fromContract);
  const policy = collectionControlPolicy(input.contract, change.collection);
  if (policy !== 'managed') {
    return refusedChange(
      change,
      label,
      `collection "${change.collection}" has control policy "${policy}"`,
      'Statements rename only collections, and fields of collections, whose control policy is "managed". Make the change in the database yourself and leave out this statement.',
    );
  }
  if (input.schema.collection(change.collection)?.options?.timeseries === undefined) {
    return sharedCollectionRefusal(change, label, fromContract, input);
  }
  return refusedChange(
    change,
    label,
    `collection "${change.collection}" is a time-series collection`,
    `${TIME_SERIES_UPDATES}, so the plan does not rewrite or delete the documents of a variant there. ${changeInContractSource('Put back the variant and its discriminator value')}; then run the command again.`,
  );
}

/**
 * How to make a variant change that other root models' documents block. A model that stays in the
 * collection can only be moved apart, or the change carried out by hand; a model that moves out
 * leaves its documents behind, so its move goes first, in a plan of its own, with its documents,
 * since the refusal is decided from the contracts and planning the same change again would refuse
 * it again.
 */
function variantRoute(
  change: VariantChange,
  moves: readonly DocumentMove[],
  staying: readonly string[],
): string {
  const keep =
    change.to === undefined
      ? `put ${variantText(change.model)} back`
      : `give ${variantText(change.model)} its discriminator value ${quoted(change.from)} again`;
  const namesOf = (move: DocumentMove) => move.copies.flatMap((copy) => copy.models);
  const moving = moves.flatMap(namesOf);
  const destinations = joinedList(
    moves.map((move) => `${modelNamesText(namesOf(move))} to collection ${quoted(move.to)}`),
  );
  const sameTarget = `That plan then changes ${moves.length === 1 ? `collection ${quoted(moves[0]?.to ?? '')}` : 'those collections'} as this one does, which the steps below expect.`;
  const firstMove = `First, move ${destinations} in the contract source, and leave ${variantText(change.model)} as it was. Then run \`prisma contract emit\`; then plan that with migration plan. ${sameTarget}\n\n${documentMovesText(moves)}\n\nUnder db update, first stop writes to collection ${quoted(change.collection)}. Then move the documents of ${modelNamesText(moving)} out of it by hand; then apply that change. Allow writes again only once it is applied: a document of ${modelNamesText(moving)} written there after the copy would not be moved. If you apply the change before the move, it can stop at the new validator of collection ${quoted(change.collection)}, which need not accept those documents.`;
  if (staying.length === 0) {
    return `A model that moves out of collection ${quoted(change.collection)} leaves its documents in it, so make the change in two plans. ${firstMove}\n\nSecond, ${thenEmit(`make the change to ${variantText(change.model)}`)}; then plan again. Or ${changeInContractSource(keep)}; then run the command again.`;
  }
  const stayAdvice = `to change only the documents of ${variantText(change.model)}, ${change.statement === undefined ? `${thenEmit('move the models to separate collections in the contract source')}; then plan again. Or ${changeInContractSource(keep)}; then run the command again.` : `${SEPARATE_THE_MODELS}.`}`;
  return moving.length === 0
    ? capitalized(stayAdvice)
    : `${capitalized(modelNamesText(moving))} ${moving.length === 1 ? 'moves' : 'move'} out of collection ${quoted(change.collection)} but ${moving.length === 1 ? 'leaves its' : 'leave their'} documents in it, so that move goes in a plan of its own before this change. ${firstMove}\n\nSecond, once that plan is applied, ${stayAdvice}`;
}

/**
 * The refusal of a change whose documents another root model stored in the same collection can
 * share: a model with the same discriminator field and value, whose documents the delete or
 * replacement would reach too.
 */
function sharedCollectionRefusal(
  change: VariantChange,
  label: string,
  fromContract: Contract,
  input: VariantInput,
): MongoPlannerConflict | undefined {
  const originCollection = collectionOfModel(fromContract.domain, change.model);
  if (originCollection === undefined) return undefined;
  const others = otherModelsReached(
    fromContract.domain,
    change.model,
    originCollection,
    { field: change.originField, value: change.from },
    undefined,
  ).filter((name) =>
    destinationKeepsModel(
      { namespaceId: change.model.namespaceId, model: name },
      matchInputOf(fromContract, input),
    ),
  );
  if (others.length === 0) return undefined;
  const matchInput = matchInputOf(fromContract, input);
  const destinationOf = (name: string) => {
    const model = destinationModelOf(
      { namespaceId: change.model.namespaceId, model: name },
      matchInput,
    );
    return model === undefined ? undefined : documentCollectionOf(input.contract, model);
  };
  const moving = others.filter(
    (name) =>
      destinationOf(name) !== undefined &&
      !sharesCollectionInDestination(
        { namespaceId: change.model.namespaceId, model: name },
        input.collectionAfterRenames(originCollection),
        matchInput,
      ),
  );
  const staying = others.filter((name) => !moving.includes(name));
  const movingModel = (name: string): MovingModel => {
    const origin = { namespaceId: change.model.namespaceId, model: name };
    return movingModelOf(matchInput, name, origin, destinationModelOf(origin, matchInput));
  };
  const moves = [...new Set(moving.map(destinationOf))]
    .filter((to): to is string => to !== undefined)
    .map((to) =>
      documentMoveOf(
        {
          schema: input.schema,
          fromContract,
          contract: input.contract,
          originFrom: originCollection,
          to,
          collectionRenames: input.collectionRenames,
        },
        moving.filter((name) => destinationOf(name) === to).map(movingModel),
      ),
    );
  const effect =
    change.to === undefined
      ? 'deleting the documents with that value would delete the documents'
      : 'replacing the value would replace it in the documents';
  return refusedChange(
    change,
    label,
    `the documents of ${modelNamesText(others)} in collection ${quoted(change.collection)} can hold ${change.originField} ${quoted(change.from)}`,
    `${sharedCollectionWhy(change.collection, others, effect)} ${variantRoute(change, moves, staying)}`,
  );
}

/**
 * The refusal of a change whose documents hold their discriminator value in a field the plan does
 * not rename to the destination's discriminator: the rewrite would select its documents by a field
 * that holds no variant's value.
 */
function unrenamedDiscriminatorRefusal(
  change: VariantChange,
  input: VariantInput,
  fromContract: ContractWithDomain,
): MongoPlannerConflict | undefined {
  const renamed = input.fieldRenameCalls.some(
    (rename) =>
      rename.collection === change.collection &&
      rename.from === change.originField &&
      rename.to === change.field,
  );
  if (change.field === change.originField || renamed) return undefined;
  const destinationBase = destinationBaseOf(change.model, change.destination, fromContract, input);
  const rename =
    destinationBase === undefined
      ? undefined
      : discriminatorRenameOf(baseOf(fromContract, change.model), destinationBase, {
          fromContract,
          contract: input.contract,
          statements: input.statements,
          fieldRenames: input.fieldRenames,
        });
  const field = quoted(change.field);
  const discriminator =
    destinationBase === undefined
      ? undefined
      : modelAt(input.contract, destinationBase)?.discriminator?.field;
  const backfill =
    destinationBase === undefined || discriminator === undefined
      ? '--backfill'
      : `--backfill ${fieldStatementText(input.contract, { ...destinationBase, field: discriminator })}`;
  const advice =
    rename === undefined
      ? twoContractChangesText(
          `make ${field} the discriminator with the variants' current values, giving every document a value in it`,
          'change the variants',
          `by a migration planned with ${backfill}, or by db update`,
        )
      : `Add ${rename.flags} and run the command again.`;
  const unrenamed = `hold their discriminator value in field ${quoted(change.originField)}, which the plan does not rename to ${field}`;
  return refusedChange(
    change,
    change.statement === undefined
      ? 'Cannot plan the migration'
      : changeLabel(change, input, fromContract),
    change.statement === undefined
      ? `the documents of ${variantText(change.model)} ${unrenamed}`
      : `its documents ${unrenamed}`,
    `The plan rewrites the documents of a variant by their value in field ${field}, which only a rename of field ${quoted(change.originField)} gives them. ${advice}`,
  );
}

function callOf(change: VariantChange): ReplaceStoredValueCall | DeleteDocumentsCall {
  if (change.byEnum !== undefined) return change.byEnum;
  return change.to === undefined
    ? new DeleteDocumentsCall({
        collection: change.collection,
        filter: variantFilter({ field: change.field, value: change.from }),
      })
    : new ReplaceStoredValueCall({
        collection: change.collection,
        field: change.field,
        from: change.from,
        to: { $literal: change.to },
      });
}

/**
 * The document rewrites a plan makes for the variants of the origin whose discriminator value the
 * destination changes or drops, as SQL plans their rows. A rename or convert statement replaces a
 * changed value in the base's collection; a changed value with no statement, and a variant the
 * destination no longer has, delete the documents that hold the old value, which the plan asks about.
 * Deletes run first, so later rewrites read fewer documents; a delete and a replacement of the same
 * value are refused for the whole plan (see `overlapRefusal`), so the order does not decide what the
 * documents end as. A rewrite that would reach the documents of another root model in the same
 * collection is refused. In a collection whose control policy is not `managed`, a statement is refused and a
 * delete left out. The discriminator is read from the destination's base, so a base that renames it
 * is followed, and a base that no longer has one keeps every document. A replacement of an enum value
 * that already moves a variant's value is that variant's replacement. With no origin contract,
 * nothing is known to have changed.
 */
export function planVariantDocumentRewrites(
  input: VariantInput,
): Result<VariantDocumentRewrites, readonly MongoPlannerConflict[]> {
  const { fromContract } = input;
  if (fromContract === null) return ok({ deletes: [], replacements: [] });
  const changes = modelCoordinates(fromContract).flatMap((origin) => {
    const change = changeOf(origin, fromContract, input);
    if (change === undefined) return [];
    const unmanagedDelete =
      change.to === undefined &&
      collectionControlPolicy(input.contract, change.collection) !== 'managed';
    return unmanagedDelete ? [] : [change];
  });
  const refusals = changes.flatMap((change) => {
    const refusal =
      collectionRefusal(change, input, fromContract) ??
      unrenamedDiscriminatorRefusal(change, input, fromContract);
    return refusal === undefined ? [] : [refusal];
  });
  if (refusals.length > 0) return notOk(refusals);
  const rewrites = changes.map((change) => ({ ...change, call: callOf(change) }));
  return ok({
    deletes: rewrites.flatMap(({ call, ...rewrite }) =>
      call instanceof DeleteDocumentsCall ? [{ ...rewrite, call }] : [],
    ),
    replacements: rewrites.flatMap(({ call, ...rewrite }) =>
      call instanceof ReplaceStoredValueCall ? [{ ...rewrite, call }] : [],
    ),
  });
}
