import {
  asNamespaceId,
  type Contract,
  type ContractWithDomain,
  valueObjectAt,
  valueObjectsWithCoordinates,
} from '@internal/contract/types';
import {
  describeMigrationStatement,
  type FieldCoordinate,
  fieldStatementText,
  type MigrationSubject,
  type ResolvedFieldRenameStatement,
  type ResolvedRenameStatement,
  type ResolvedValueObjectFieldRenameStatement,
  valueObjectFieldStatementText,
} from '@internal/framework-components/control';
import {
  collectionOfModel,
  embeddingModelOf,
  type MongoContract,
  ownEmbedStoredNamesOf,
  ownStoredNameOf,
  ownStoredNamesOf,
  type SelectedVariant,
  sameKindOfDocumentIn,
  type ValidatorDocumentShape,
  validatorDocumentShapesOf,
  variantFilter,
} from '@internal/mongo-contract';
import type { MongoSchemaIR } from '@internal/mongo-schema-ir';
import { notOk, ok, type Result } from '@internal/utils/result';
import { unrewritableKeyReason } from './migration-factories';
import { collectionControlOf, collectionControlPolicy } from './mongo-control-policy';
import { modelCoordinates, sameModel } from './mongo-model-coordinates';
import { capitalized, changeInContractSource, thenEmit } from './mongo-plan-text';
import type { MongoPlannerConflict } from './mongo-planner-conflict';
import { fieldRenamesConflict } from './mongo-rename-conflicts';
import {
  type ArrivalOf,
  type PlannedRewrite,
  type RewriteCollection,
  rewriteRefusals,
} from './mongo-rewrite-refusals';
import { modelAt } from './mongo-statement-planning';
import { renameRefused } from './mongo-storage-renames';
import {
  type StoredPlace,
  type StoredType,
  storedPlacesOf,
  type UnlistedPlace,
} from './mongo-stored-places';
import { suppressedCallWarning } from './mongo-suppressed-calls';
import { onlyFormOf } from './mongo-value-form';
import { RemoveStoredKeyCall, RenameStoredKeyCall } from './op-factory-call';
import { type JsonPathStep, jsonPathText } from './stored-key-path';

/** What changes for one field of a value object or an embedded model: its key `from` becomes `to`, or, with no `to`, is removed. */
interface KeyChange {
  readonly type: StoredType;
  /** The field as the origin contract names it. */
  readonly subject: Extract<MigrationSubject, { readonly kind: 'field' | 'valueObjectField' }>;
  readonly from: string;
  readonly to: string | undefined;
  readonly statement:
    | ResolvedFieldRenameStatement
    | ResolvedValueObjectFieldRenameStatement
    | undefined;
}

/** A key rewrite the plan makes: its call, the field it is about, and the statement it carries out. */
export interface StoredKeyRewrite<
  Call extends RenameStoredKeyCall | RemoveStoredKeyCall =
    | RenameStoredKeyCall
    | RemoveStoredKeyCall,
> {
  readonly call: Call;
  readonly subject: MigrationSubject;
  readonly statement: KeyChange['statement'];
  /** The variant whose documents the call selects; `undefined` for a root model's documents. */
  readonly variant: SelectedVariant | undefined;
}

/** The key rewrites of a plan: renames, run first in the rewrite step, and removals, run last. */
export interface StoredKeyRewrites {
  /** One for each key rename a collection's control policy left out of the plan. */
  readonly warnings: readonly MongoPlannerConflict[];
  readonly renames: readonly StoredKeyRewrite<RenameStoredKeyCall>[];
  readonly removals: readonly StoredKeyRewrite<RemoveStoredKeyCall>[];
}

interface StoredKeyInput {
  readonly statements: readonly ResolvedRenameStatement[];
  readonly fromContract: Contract | null;
  readonly contract: MongoContract;
  /** The schema the plan starts from, with each renamed collection under its new name. */
  readonly schema: MongoSchemaIR;
  /** The schema the destination contract describes. */
  readonly destination: MongoSchemaIR;
  /** How a model that blocks a rewrite arrives in its collection, for the refusal's earlier-migration route; `undefined` without an origin contract. */
  readonly arrivalOf: ArrivalOf | undefined;
}

function valueObjectChanges(
  fromContract: ContractWithDomain,
  contract: MongoContract,
  statements: readonly ResolvedRenameStatement[],
): readonly KeyChange[] {
  return valueObjectsWithCoordinates(fromContract.storage).flatMap(
    ({ coordinate, valueObject }) => {
      const destination = valueObjectAt(contract.storage, coordinate);
      if (destination === undefined) return [];
      return Object.keys(valueObject.fields).flatMap((field): KeyChange[] => {
        const subject = {
          kind: 'valueObjectField' as const,
          namespaceId: asNamespaceId(coordinate.namespaceId),
          valueObject: coordinate.entityName,
          field,
        };
        const type: StoredType = { kind: 'valueObject', valueObject: coordinate };
        const statement = statements.find(
          (each): each is ResolvedValueObjectFieldRenameStatement =>
            each.entity === 'valueObjectField' &&
            each.from.namespaceId === subject.namespaceId &&
            each.from.valueObject === subject.valueObject &&
            each.from.field === field,
        );
        if (statement !== undefined) {
          return [{ type, subject, from: field, to: statement.to.field, statement }];
        }
        const takenByRename = statements.some(
          (each) =>
            each.entity === 'valueObjectField' &&
            each.from.namespaceId === subject.namespaceId &&
            each.from.valueObject === subject.valueObject &&
            each.from.field !== field &&
            each.to.field === field,
        );
        return Object.hasOwn(destination.fields, field) && !takenByRename
          ? []
          : [{ type, subject, from: field, to: undefined, statement: undefined }];
      });
    },
  );
}

function sameField(a: FieldCoordinate, b: FieldCoordinate): boolean {
  return sameModel(a, b) && a.field === b.field;
}

function embeddedModelChanges(
  fromContract: ContractWithDomain,
  contract: MongoContract,
  statements: readonly ResolvedRenameStatement[],
): readonly KeyChange[] {
  return modelCoordinates(fromContract).flatMap((coordinate) => {
    if (embeddingModelOf(fromContract.domain, coordinate) === undefined) return [];
    if (embeddingModelOf(contract.domain, coordinate) === undefined) return [];
    const origin = modelAt(fromContract, coordinate);
    const destination = modelAt(contract, coordinate);
    if (origin === undefined || destination === undefined) return [];
    const kept = new Set([
      ...Object.values(ownStoredNamesOf(destination)),
      ...Object.values(ownEmbedStoredNamesOf(destination)),
    ]);
    const type: StoredType = { kind: 'embeddedModel', model: coordinate };
    const takenByRename = new Set(
      statements.flatMap((each) => {
        if (each.entity !== 'field' || !sameModel(each.from, coordinate)) return [];
        const from = Object.hasOwn(origin.fields, each.from.field)
          ? ownStoredNameOf(origin, each.from.field)
          : undefined;
        const to = Object.hasOwn(destination.fields, each.to.field)
          ? ownStoredNameOf(destination, each.to.field)
          : undefined;
        return to === undefined || to === from ? [] : [to];
      }),
    );
    const named = (field: string) =>
      statements.some(
        (each) =>
          each.entity === 'field' &&
          sameModel(each.from, coordinate) &&
          (each.from.field === field || each.to.field === field),
      );
    for (const field of Object.keys(origin.fields)) {
      if (!Object.hasOwn(destination.fields, field) || named(field)) continue;
      const to = ownStoredNameOf(destination, field);
      if (to !== ownStoredNameOf(origin, field)) takenByRename.add(to);
    }
    return Object.entries(ownStoredNamesOf(origin)).flatMap(([field, from]): KeyChange[] => {
      const subject = { kind: 'field' as const, ...coordinate, field };
      const statement = statements.find(
        (each): each is ResolvedFieldRenameStatement =>
          each.entity === 'field' && sameField(each.from, subject),
      );
      if (statement !== undefined) {
        const to = Object.hasOwn(destination.fields, statement.to.field)
          ? ownStoredNameOf(destination, statement.to.field)
          : undefined;
        return to === undefined || to === from ? [] : [{ type, subject, from, to, statement }];
      }
      const to =
        Object.hasOwn(destination.fields, field) && !named(field)
          ? ownStoredNameOf(destination, field)
          : undefined;
      if (to !== undefined && to !== from) {
        return [{ type, subject, from, to, statement: undefined }];
      }
      return kept.has(from) && !takenByRename.has(from)
        ? []
        : [{ type, subject, from, to: undefined, statement: undefined }];
    });
  });
}

/** A change of the contract source that leaves the key as the origin has it, then the run again. */
function keptInContract(keep: string): string {
  return `${changeInContractSource(keep)}; then run the command again`;
}

/** The field a key change is about, as a refusal names it. */
function fieldText(change: KeyChange, contracts: StoredKeyContracts): string {
  return change.subject.kind === 'valueObjectField'
    ? `value object field "${valueObjectFieldStatementText(contracts.fromContract, change.subject)}"`
    : `field "${fieldStatementText(contracts.fromContract, change.subject)}"`;
}

interface StoredKeyContracts {
  readonly fromContract: ContractWithDomain;
  readonly contract: MongoContract;
}

function refused(
  change: KeyChange,
  contracts: StoredKeyContracts,
  reason: string,
  why: (advice: string) => string,
): MongoPlannerConflict {
  if (change.statement === undefined && change.to !== undefined) {
    return renameRefused(
      undefined,
      `Cannot rename key "${change.from}" to "${change.to}" of ${fieldText(change, contracts)}: ${reason}`,
      `The stored name of ${fieldText(change, contracts)} changes from "${change.from}" to "${change.to}". ${why(keptInContract(`give the field its stored name "${change.from}" again`))}`,
    );
  }
  if (change.statement === undefined) {
    return {
      kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
      summary: `Cannot remove ${fieldText(change, contracts)}: ${reason}`,
      why: why(keptInContract('put the field back')),
    };
  }
  return {
    kind: 'MIGRATION.STATEMENT_REFUSED',
    summary: `Cannot ${describeMigrationStatement(change.statement, contracts.fromContract, contracts.contract)}: ${reason}`,
    why: why(
      `${thenEmit(`in the contract source, give ${fieldText(change, contracts)} its stored name "${change.from}" again, or put the field back and leave out this statement`)}; then run the command again`,
    ),
    refusedStatement: change.statement,
  };
}

function placeText(place: Pick<StoredPlace, 'collection' | 'field'>): string {
  return `field "${place.field}" of collection "${place.collection}"`;
}

function unlistedRefusal(
  change: KeyChange,
  place: UnlistedPlace,
  contracts: StoredKeyContracts,
): MongoPlannerConflict {
  const byHand = (advice: string) =>
    change.statement === undefined
      ? `So ${advice}.`
      : `Rewrite ${placeText(place)} yourself, in a dataTransform operation of the migration.ts that migration plan writes or in mongosh. Or ${advice}.`;
  if (place.reach.kind === 'containsItself') {
    return refused(
      change,
      contracts,
      `${placeText(place)} holds it inside "${place.reach.type}", which contains itself, so the documents can hold it at any depth`,
      (advice) =>
        `The plan rewrites a key at every path from a field to its objects, and a type that contains itself has no last path. ${byHand(advice)}`,
    );
  }
  return refused(
    change,
    contracts,
    `${placeText(place)} holds a ${place.reach.kind} of value objects`,
    (advice) =>
      `The plan rewrites a key only in a field that holds a value object, a list of them, or an embedded model. ${byHand(advice)}`,
  );
}

function unrewritableKeyRefusal(
  change: KeyChange,
  keys: readonly string[],
  contracts: StoredKeyContracts,
): MongoPlannerConflict | undefined {
  for (const key of keys) {
    const reason = unrewritableKeyReason(key);
    if (reason === undefined) continue;
    return refused(
      change,
      contracts,
      `the stored name "${key}" cannot be rewritten`,
      (advice) => `${reason}, so the plan cannot rewrite the key. ${capitalized(advice)}.`,
    );
  }
  if (change.to === undefined) return undefined;
  const reason = unrewritableKeyReason(change.to);
  return reason === undefined
    ? undefined
    : refused(
        change,
        contracts,
        `the stored name "${change.to}" cannot be written`,
        (advice) =>
          `${reason}. ${thenEmit('In the contract source, give the field, with @map, a stored name without "." that does not start with "$"')}; then run the command again. Or ${advice}.`,
      );
}

/** One key rewrite at one path, with the models whose documents it is planned for. */
interface PlannedKeyRewrite {
  readonly change: KeyChange;
  readonly place: StoredPlace;
  readonly path: readonly JsonPathStep[];
  readonly models: string[];
}

function rewriteKey(place: StoredPlace, path: readonly JsonPathStep[]): string {
  return JSON.stringify([place.collection, place.field, jsonPathText(path), place.variant ?? null]);
}

function callOf(planned: PlannedKeyRewrite): RenameStoredKeyCall | RemoveStoredKeyCall {
  const { change, place, path } = planned;
  const at = { collection: place.collection, field: place.field, path: jsonPathText(path) };
  const filter = place.variant === undefined ? {} : { filter: variantFilter(place.variant) };
  return change.to === undefined
    ? new RemoveStoredKeyCall({ ...at, ...filter })
    : new RenameStoredKeyCall({ ...at, to: change.to, ...filter });
}

function plannedRewriteOf(
  planned: PlannedKeyRewrite,
  contracts: StoredKeyContracts,
): PlannedRewrite {
  return {
    kind: planned.change.to === undefined ? 'removeStoredKey' : 'renameStoredKey',
    collection: planned.place.collection,
    field: planned.place.field,
    variant: planned.place.variant,
    model: planned.place.model,
    storedKey: { key: fieldText(planned.change, contracts), together: planned.models },
    statement: planned.change.statement,
    keepAdvice:
      planned.change.statement !== undefined
        ? undefined
        : planned.change.to === undefined
          ? 'put the field back'
          : `give the field its stored name ${JSON.stringify(planned.change.from)} again`,
  };
}

function policyRefusal(
  change: KeyChange,
  place: StoredPlace,
  policy: string,
  contracts: StoredKeyContracts,
): MongoPlannerConflict {
  return refused(
    change,
    contracts,
    `collection "${place.collection}" has control policy "${policy}"`,
    (advice) =>
      change.statement === undefined
        ? `The plan rewrites keys only in collections whose control policy is "managed". Make the change in the database yourself, or ${advice}.`
        : 'Statements rename only collections, and fields of collections, whose control policy is "managed". Make the change in the database yourself and leave out this statement.',
  );
}

export function rewriteCollectionOf(schema: MongoSchemaIR, name: string): RewriteCollection {
  const collection = schema.collection(name);
  return {
    timeSeries: collection?.options?.timeseries !== undefined,
    validator: collection?.validator?.jsonSchema,
  };
}

/**
 * The key rewrites of the fields of value objects and embedded models a plan makes. A value object or embedded model of the origin is compared, field by field, with the one of the same name in the destination: a rename statement renames a field's key, and a field whose stored name the destination no longer has, which no statement renames, is removed, which the plan asks about. Each rewrite acts at every place the destination's documents hold the type, in a collection the plan keeps, with the destination's names on the path; renames run outer keys first. A rename in a collection whose control policy is not `managed` is refused, and a removal there is left out, as top-level removals are. With no origin contract, the removals are read from the two validators.
 */
export function planStoredKeyRewrites(
  input: StoredKeyInput,
): Result<StoredKeyRewrites, readonly MongoPlannerConflict[]> {
  const { fromContract, contract } = input;
  if (fromContract === null) {
    const removals = validatorKeyRemovals(input);
    const refusals = removals.flatMap(({ call, key }) =>
      rewriteRefusals(
        {
          kind: 'removeStoredKey',
          collection: call.options.collection,
          field: call.options.field,
          variant: undefined,
          model: undefined,
          storedKey: { key: `key ${JSON.stringify(key)}`, together: [] },
          keepAdvice: 'put the field back',
          statement: undefined,
        },
        contract,
        rewriteCollectionOf(input.schema, call.options.collection),
        undefined,
      ),
    );
    return refusals.length > 0
      ? notOk(dedupe(refusals))
      : ok({
          warnings: [],
          renames: [],
          removals: removals.map(({ key: _, ...removal }) => removal),
        });
  }
  const contracts = { fromContract, contract };
  const changes = [
    ...valueObjectChanges(fromContract, contract, input.statements),
    ...embeddedModelChanges(fromContract, contract, input.statements),
  ];
  const placesOf = storedPlacesOf(contract);
  const managedLive = (change: KeyChange) => {
    const places = placesOf(change.type);
    return (
      places.ok &&
      places.value.some(
        (place) =>
          input.schema.collection(place.collection) !== undefined &&
          collectionControlPolicy(contract, place.collection) === 'managed',
      )
    );
  };
  const keyConflict = fieldRenamesConflict(
    changes.flatMap((change) => {
      const { subject, to } = change;
      const collection =
        subject.kind === 'field' ? collectionOfModel(fromContract.domain, subject) : undefined;
      return subject.kind !== 'field' ||
        to === undefined ||
        collection === undefined ||
        change.statement?.entity === 'valueObjectField' ||
        !managedLive(change)
        ? []
        : [
            {
              rename: {
                from: subject,
                to: change.statement?.entity === 'field' ? change.statement.to : subject,
                statement: change.statement?.entity === 'field' ? change.statement : undefined,
              },
              collection,
              nameKind: { kind: 'embedded', model: subject.model },
              from: change.from,
              to,
            },
          ];
    }),
    contracts,
    () => false,
  );
  if (keyConflict !== undefined) return notOk([keyConflict]);
  const conflicts: MongoPlannerConflict[] = [];
  const warnings: MongoPlannerConflict[] = [];
  const planned = new Map<string, PlannedKeyRewrite>();
  for (const change of changes) {
    const places = placesOf(change.type);
    if (!places.ok) {
      conflicts.push(unlistedRefusal(change, places.failure, contracts));
      continue;
    }
    for (const place of places.value) {
      if (input.schema.collection(place.collection) === undefined) continue;
      const policy = collectionControlPolicy(contract, place.collection);
      if (policy !== 'managed' && change.statement === undefined) {
        if (change.to !== undefined) {
          const path: readonly JsonPathStep[] = [
            ...place.steps,
            { kind: 'member', name: change.from },
          ];
          warnings.push(
            suppressedCallWarning(
              callOf({ change, place, path, models: [place.model.model] }),
              place.collection,
              collectionControlOf(contract, fromContract, place.collection),
            ),
          );
        }
        continue;
      }
      const refusal =
        policy !== 'managed'
          ? policyRefusal(change, place, policy, contracts)
          : unrewritableKeyRefusal(
              change,
              [
                place.field,
                ...place.steps.flatMap((step) => (step.kind === 'member' ? [step.name] : [])),
                change.from,
              ],
              contracts,
            );
      if (refusal !== undefined) {
        conflicts.push(refusal);
        continue;
      }
      const path: readonly JsonPathStep[] = [...place.steps, { kind: 'member', name: change.from }];
      const key = JSON.stringify([rewriteKey(place, path), change.to ?? null]);
      const known = planned.get(key);
      if (known !== undefined) {
        known.models.push(place.model.model);
        continue;
      }
      planned.set(key, { change, place, path, models: [place.model.model] });
    }
  }
  for (const each of planned.values()) {
    conflicts.push(
      ...rewriteRefusals(
        plannedRewriteOf(each, contracts),
        contract,
        rewriteCollectionOf(input.schema, each.place.collection),
        input.arrivalOf,
      ),
    );
  }
  if (conflicts.length > 0) return notOk(dedupe(conflicts));
  const rewrites = [...planned.values()]
    .map((each, order) => ({ each, order }))
    .sort((a, b) => a.each.path.length - b.each.path.length || a.order - b.order)
    .map(({ each }) => ({
      call: callOf(each),
      subject: each.change.subject,
      statement: each.change.statement,
      variant: each.place.variant,
    }));
  return ok({
    warnings,
    renames: rewrites.flatMap(({ call, ...rewrite }) =>
      call instanceof RenameStoredKeyCall ? [{ ...rewrite, call }] : [],
    ),
    removals: rewrites.flatMap(({ call, ...rewrite }) =>
      call instanceof RemoveStoredKeyCall ? [{ ...rewrite, call }] : [],
    ),
  });
}

function dedupe(conflicts: readonly MongoPlannerConflict[]): readonly MongoPlannerConflict[] {
  const seen = new Set<string>();
  return conflicts.filter((conflict) => {
    const key = JSON.stringify([conflict.kind, conflict.summary, conflict.why]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The closed objects a property schema describes, each with its keys, by the path to it. None are described inside an object that accepts other keys, or where a value has several forms besides `null`. */
type ClosedObjects = ReadonlyMap<
  string,
  { readonly steps: readonly JsonPathStep[]; readonly keys: readonly string[] }
>;

function closedObjectsOf(schema: unknown, steps: readonly JsonPathStep[] = []): ClosedObjects {
  const form = onlyFormOf(schema);
  if (form === undefined) return new Map();
  const { properties, items } = form;
  const closed =
    form['additionalProperties'] === false && isRecord(properties) ? properties : undefined;
  return new Map([
    ...(closed === undefined
      ? []
      : [[jsonPathText(steps), { steps, keys: Object.keys(closed) }] as const]),
    ...Object.entries(closed ?? {}).flatMap(([name, property]) => [
      ...closedObjectsOf(property, [...steps, { kind: 'member', name }]),
    ]),
    ...closedObjectsOf(items, [...steps, { kind: 'wildcard' }]),
  ]);
}

/** The keys that the objects inside a root field have lost, with the path to those objects, when both validators show it for every kind of document: each that had the field is still there and has it, and all of them describe a closed object at the path, in the new validator without the key. */
function keysLostIn(
  field: string,
  kindsBefore: readonly ValidatorDocumentShape[],
  kindsAfter: readonly ValidatorDocumentShape[],
): readonly { readonly steps: readonly JsonPathStep[]; readonly key: string }[] {
  const mayHaveField = (kind: ValidatorDocumentShape) =>
    !kind.closed || Object.hasOwn(kind.properties, field);
  const before = kindsBefore.filter(mayHaveField);
  const after = kindsAfter.filter(mayHaveField);
  const areAllKept = before.every((kind) => {
    const same = sameKindOfDocumentIn(kindsAfter, kind);
    return same !== undefined && mayHaveField(same.shape);
  });
  if (!areAllKept) return [];
  const objectsIn = (kinds: readonly ValidatorDocumentShape[]) =>
    kinds.map(({ properties }) => closedObjectsOf(properties[field]));
  const objectsBefore = objectsIn(before);
  const objectsAfter = objectsIn(after);
  return [...(objectsBefore[0] ?? [])].flatMap(([path, { steps }]) => {
    if (![...objectsBefore, ...objectsAfter].every((objects) => objects.has(path))) return [];
    const keysIn = (kinds: readonly ClosedObjects[]) =>
      new Set(kinds.flatMap((objects) => objects.get(path)?.keys ?? []));
    const kept = keysIn(objectsAfter);
    return [...keysIn(objectsBefore)]
      .filter((key) => !kept.has(key))
      .sort()
      .map((key) => ({ steps, key }));
  });
}

/**
 * Without an origin contract, a key inside a root field is known removed only when the two validators show that every document has lost it, because the removal changes every document of the collection. It is named by its storage name, the collection, field and keys joined by dots.
 */
function validatorKeyRemovals(
  input: StoredKeyInput,
): readonly (StoredKeyRewrite<RemoveStoredKeyCall> & { readonly key: string })[] {
  return input.schema.collections.flatMap((origin) => {
    const collection = origin.name;
    if (collectionControlPolicy(input.contract, collection) !== 'managed') return [];
    const destination = input.destination.collection(collection);
    if (destination?.validator === undefined || origin.validator === undefined) return [];
    const kindsBefore = validatorDocumentShapesOf(origin.validator.jsonSchema);
    const kindsAfter = validatorDocumentShapesOf(destination.validator.jsonSchema);
    const fields = new Set(kindsBefore.flatMap(({ properties }) => Object.keys(properties)));
    return [...fields].flatMap((field) =>
      keysLostIn(field, kindsBefore, kindsAfter).flatMap(({ steps, key }) => {
        const members = steps.flatMap((step) => (step.kind === 'member' ? [step.name] : []));
        const names = [field, ...members, key];
        if (names.some((name) => unrewritableKeyReason(name) !== undefined)) return [];
        return [
          {
            call: new RemoveStoredKeyCall({
              collection,
              field,
              path: jsonPathText([...steps, { kind: 'member', name: key }]),
            }),
            subject: { kind: 'storage' as const, name: [collection, ...names].join('.') },
            statement: undefined,
            variant: undefined,
            key,
          },
        ];
      }),
    );
  });
}
