import type { Contract, ControlPolicy } from '@internal/contract/types';
import {
  canonicalizeSchemasForVerification,
  contractToMongoSchemaIR,
} from '@internal/family-mongo/control';
import {
  isDisabledChangeStream,
  isSimpleCollation,
  reportedCappedMax,
  reportedCappedSize,
} from '@internal/family-mongo/schema-verify';
import {
  canonicalize,
  indexLookupKey,
  isSameValidatorSchema,
  type MongoContract,
  type PairedDocumentShape,
  type ParsedValidator,
  pairValidators,
  parseValidator,
} from '@internal/mongo-contract';
import type {
  MongoSchemaCollectionOptions,
  MongoSchemaIndex,
  MongoSchemaValidator,
} from '@internal/mongo-schema-ir';
import { deepEqual, MongoSchemaCollection, MongoSchemaIR } from '@internal/mongo-schema-ir';
import { ifDefined } from '@internal/utils/defined';
import { collectionHasOptions, writesCollectionCreate } from './mongo-collection-creates';
import {
  type CollectionControl,
  collectionControlOf,
  declaredCollection,
} from './mongo-control-policy';
import type { MongoPlannerConflict } from './mongo-planner-conflict';
import type { OpFactoryCall } from './op-factory-call';
import {
  CollModCall,
  CreateCollectionCall,
  CreateIndexCall,
  DropCollectionCall,
  DropIndexCall,
  schemaCollectionToCreateCollectionOptions,
  schemaIndexToCreateIndexOptions,
} from './op-factory-call';

function validatorsEqual(
  a: MongoSchemaValidator | undefined,
  b: MongoSchemaValidator | undefined,
): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    a.validationLevel === b.validationLevel &&
    a.validationAction === b.validationAction &&
    isSameValidatorSchema(a.jsonSchema, b.jsonSchema)
  );
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Each field a root model or variant of the validator declares, with the schemas they give it. */
function propertiesOf({ documentShapes }: ParsedValidator): Record<string, readonly unknown[]> {
  const schemas = new Map<string, unknown[]>();
  for (const shape of documentShapes) {
    for (const [field, fieldSchema] of Object.entries(shape.properties)) {
      schemas.set(field, [...(schemas.get(field) ?? []), fieldSchema]);
    }
  }
  return Object.fromEntries(schemas);
}

/** Whether two lists hold the same schemas, whatever their order and however often each appears. */
function sameSchemas(a: readonly unknown[], b: readonly unknown[]): boolean {
  const allIn = (schemas: readonly unknown[], others: readonly unknown[]) =>
    schemas.every((schema) => others.some((other) => isSameValidatorSchema(schema, other)));
  return allIn(a, b) && allIn(b, a);
}

interface PropertyChanges {
  readonly changed: readonly string[];
  readonly added: readonly string[];
  readonly removed: readonly string[];
}

function propertyChanges<Property>(
  origin: Readonly<Record<string, Property>>,
  dest: Readonly<Record<string, Property>>,
  isSame: (a: Property, b: Property) => boolean,
): PropertyChanges {
  return {
    changed: Object.entries(dest).flatMap(([field, property]) => {
      const before = Object.hasOwn(origin, field) ? origin[field] : undefined;
      return before === undefined || isSame(before, property) ? [] : [field];
    }),
    added: Object.keys(dest).filter((field) => !Object.hasOwn(origin, field)),
    removed: Object.keys(origin).filter((field) => !Object.hasOwn(dest, field)),
  };
}

/** The property changes of each kind of document both validators describe that the collection-wide changes do not name, each in the words of the documents it applies to. */
function shapeChanges(
  pairs: readonly PairedDocumentShape[],
  named: PropertyChanges,
): PropertyChanges {
  const changes = pairs.flatMap(({ before, after, matchedBy }) => {
    if (matchedBy !== 'kind' || after.discriminator === undefined) return [];
    const { field, value } = after.discriminator;
    const where = ` in documents whose ${field} is ${JSON.stringify(value)}`;
    const found = propertyChanges(before.properties, after.properties, isSameValidatorSchema);
    const unnamed = (kind: keyof PropertyChanges) =>
      found[kind].filter((each) => !named[kind].includes(each)).map((each) => `${each}${where}`);
    return [{ changed: unnamed('changed'), added: unnamed('added'), removed: unnamed('removed') }];
  });
  return {
    changed: changes.flatMap(({ changed }) => changed),
    added: changes.flatMap(({ added }) => added),
    removed: changes.flatMap(({ removed }) => removed),
  };
}

/**
 * A label naming the properties whose schema changed, so a dry run shows what a validator update does: `Update validator on items (changed: meta; added: note)`. A change of a variant's properties that the collection's properties as a whole do not show names the variant's documents. A field is only called changed in a kind of document that both validators are known to describe; one that is added or removed is in no kind of document of the other validator.
 */
function validatorUpdateLabel(
  collName: string,
  origin: MongoSchemaValidator,
  dest: MongoSchemaValidator,
): string {
  const before = parseValidator(origin.jsonSchema);
  const after = parseValidator(dest.jsonSchema);
  const whole = propertyChanges(propertiesOf(before), propertiesOf(after), sameSchemas);
  const { documentShapes: pairs } = pairValidators(before, after);
  const isKnownToChange = (field: string) =>
    pairs.some((pair) =>
      propertyChanges(
        pair.before.properties,
        pair.after.properties,
        isSameValidatorSchema,
      ).changed.includes(field),
    );
  const known = { ...whole, changed: whole.changed.filter(isKnownToChange) };
  const ofVariants = shapeChanges(pairs, known);
  const changed = [...known.changed, ...ofVariants.changed];
  const added = [...whole.added, ...ofVariants.added];
  const removed = [...whole.removed, ...ofVariants.removed];
  const parts = [
    ...(changed.length > 0 ? [`changed: ${changed.join(', ')}`] : []),
    ...(added.length > 0 ? [`added: ${added.join(', ')}`] : []),
    ...(removed.length > 0 ? [`removed: ${removed.join(', ')}`] : []),
  ];
  return parts.length === 0
    ? `Update validator on ${collName}`
    : `Update validator on ${collName} (${parts.join('; ')})`;
}

type FilledIn = (value: unknown, mayBeDefault: boolean) => boolean;

const never: FilledIn = () => false;
const byLocale: FilledIn = (_value, mayBeDefault) => mayBeDefault;
const is =
  (filledIn: unknown): FilledIn =>
  (value) =>
    value === filledIn;

/**
 * The keys of an option that a contract states and the planner receives, each with a test for a
 * value that means the same as leaving the key out. MongoDB reports more keys than these, and newer
 * versions add to them; none of those is a change the user made. MongoDB's default for four fields
 * of a collation depends on the locale, so a value the database reports for them may be that
 * default, unless the contract the database was signed with states it:
 * https://www.mongodb.com/docs/manual/reference/collation-locales-defaults/
 */
const COMPARED_KEYS = {
  timeseries: { timeField: never, metaField: never, granularity: is('seconds') },
  clusteredIndex: { name: is('_id_') },
  collation: {
    locale: never,
    strength: is(3),
    caseLevel: is(false),
    numericOrdering: is(false),
    maxVariable: is('punct'),
    caseFirst: byLocale,
    alternate: byLocale,
    backwards: byLocale,
    normalization: byLocale,
  },
} as const;

type ComparedOption = keyof typeof COMPARED_KEYS;

const COMPARED_OPTIONS: readonly ComparedOption[] = ['timeseries', 'collation', 'clusteredIndex'];

/** `options` as MongoDB reports them for a collection created with them. */
function reportedOptions(options: MongoSchemaCollectionOptions | undefined) {
  const capped = options?.capped;
  const collation = options?.collation;
  const images = options?.changeStreamPreAndPostImages;
  return {
    capped: capped && {
      size: reportedCappedSize(capped.size),
      ...(capped.max === undefined ? {} : { max: reportedCappedMax(capped.max) }),
    },
    timeseries: options?.timeseries,
    collation: isSimpleCollation(collation) ? undefined : collation,
    clusteredIndex: options?.clusteredIndex,
    changeStreamPreAndPostImages: isDisabledChangeStream(images) ? undefined : images,
  };
}

/** The compared keys of an option's value, without those that `other` leaves out and that mean the same left out. */
function comparableOption(
  option: ComparedOption,
  value: unknown,
  other: unknown,
  mayBeDefault: (key: string) => boolean = () => false,
): unknown {
  if (!isPlainObject(value)) return value;
  const keys: Readonly<Record<string, FilledIn>> = COMPARED_KEYS[option];
  return Object.fromEntries(
    Object.entries(value).filter(
      ([key, given]) =>
        Object.hasOwn(keys, key) &&
        ((isPlainObject(other) && Object.hasOwn(other, key)) ||
          !keys[key]?.(given, mayBeDefault(key))),
    ),
  );
}

/** Where the options a plan starts from come from. */
interface OriginSource {
  readonly fromDatabase: boolean;
  /** The keys of the collection's collation whose value in the database is the one that the contract the database was signed with states; none when that contract is not known. */
  readonly statedCollationKeys: readonly string[];
}

interface ImmutableOptionChange {
  readonly option: 'capped' | ComparedOption;
  readonly from: unknown;
  readonly to: unknown;
}

function immutableOptionChange(
  originOptions: MongoSchemaCollectionOptions | undefined,
  destOptions: MongoSchemaCollectionOptions | undefined,
  source: OriginSource,
): ImmutableOptionChange | undefined {
  const origin = reportedOptions(originOptions);
  const dest = reportedOptions(destOptions);
  const changes: readonly ImmutableOptionChange[] = [
    { option: 'capped', from: origin.capped, to: dest.capped },
    ...COMPARED_OPTIONS.map((option) => ({
      option,
      from: comparableOption(
        option,
        origin[option],
        dest[option],
        (key) => source.fromDatabase && !source.statedCollationKeys.includes(key),
      ),
      to: comparableOption(
        option,
        dest[option],
        source.fromDatabase ? dest[option] : origin[option],
      ),
    })),
  ];
  return changes.find(({ from, to }) => canonicalize(from) !== canonicalize(to));
}

function changedValuesText({ from, to }: ImmutableOptionChange): string {
  const shown = (value: unknown) => (value === undefined ? 'unset' : JSON.stringify(value));
  if (!isPlainObject(from) || !isPlainObject(to)) return `from ${shown(from)} to ${shown(to)}`;
  return [...new Set([...Object.keys(from), ...Object.keys(to)])]
    .filter((key) => canonicalize(from[key]) !== canonicalize(to[key]))
    .map((key) => `${key} from ${shown(from[key])} to ${shown(to[key])}`)
    .join(', ');
}

export interface CollectionDiff {
  readonly collCreates: readonly OpFactoryCall[];
  readonly drops: readonly OpFactoryCall[];
  readonly creates: readonly OpFactoryCall[];
  readonly validatorOps: readonly OpFactoryCall[];
  readonly mutableOptionOps: readonly OpFactoryCall[];
  readonly collDrops: readonly OpFactoryCall[];
  readonly conflicts: readonly MongoPlannerConflict[];
}

export function callsOf(diff: CollectionDiff): readonly OpFactoryCall[] {
  return [
    ...diff.collCreates,
    ...diff.drops,
    ...diff.creates,
    ...diff.validatorOps,
    ...diff.mutableOptionOps,
    ...diff.collDrops,
  ];
}

/**
 * The calls for one collection. Indexes are paired in `originColl` and `destColl`, which may hold indexes in the form the verifier compares; each create is built from the contract's index as written, in `writtenDestColl`.
 */
function planCollectionDiff(
  collName: string,
  originColl: MongoSchemaCollection | undefined,
  destColl: MongoSchemaCollection | undefined,
  writtenDestColl: MongoSchemaCollection | undefined,
  source: OriginSource,
): CollectionDiff {
  const collCreates: OpFactoryCall[] = [];
  const drops: OpFactoryCall[] = [];
  const creates: OpFactoryCall[] = [];
  const validatorOps: OpFactoryCall[] = [];
  const mutableOptionOps: OpFactoryCall[] = [];
  const collDrops: OpFactoryCall[] = [];
  const conflicts: MongoPlannerConflict[] = [];

  if (!originColl) {
    // Provision contract-declared collections that are absent from
    // the live database. MongoDB lazily materialises a collection
    // on first write, so subsequent `createIndex` calls in the same
    // plan would create the collection for us implicitly — but the
    // schema verifier treats an unmaterialised contract collection
    // as a `missing_table` issue, so a plan that lacks both options
    // and indexes (e.g. a plain `users` collection from the init
    // scaffold) ends up provisioning nothing and failing verify.
    // The planner therefore emits an explicit createCollection for
    // any contract collection that has options/validator OR no
    // indexes to ride along on. Collections that have indexes
    // continue to rely on createIndex for materialisation, keeping
    // existing plans byte-stable.
    if (destColl && writesCollectionCreate(destColl)) {
      const opts = collectionHasOptions(destColl)
        ? schemaCollectionToCreateCollectionOptions(destColl)
        : undefined;
      collCreates.push(new CreateCollectionCall(collName, opts));
    }
  } else if (!destColl) {
    collDrops.push(new DropCollectionCall(collName));
  } else {
    const immutableChange = immutableOptionChange(originColl.options, destColl.options, source);
    if (immutableChange) {
      conflicts.push({
        kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
        summary: `Cannot change collection option '${immutableChange.option}' on ${collName}`,
        why: `Prisma cannot plan a change to the '${immutableChange.option}' option of a collection that exists: ${changedValuesText(immutableChange)}. Give the option its old value in the contract again.`,
      });
    }

    const mutableCall = planMutableOptionsDiffCall(collName, originColl.options, destColl.options);
    if (mutableCall) mutableOptionOps.push(mutableCall);

    const validatorCall = planValidatorDiffCall(collName, originColl.validator, destColl.validator);
    if (validatorCall) validatorOps.push(validatorCall);
  }

  const originLookup = new Map<string, MongoSchemaIndex>();
  if (originColl) {
    for (const idx of originColl.indexes) {
      originLookup.set(indexLookupKey(idx), idx);
    }
  }

  const destLookup = new Map<string, MongoSchemaIndex>();
  if (destColl) {
    for (const idx of destColl.indexes) {
      destLookup.set(indexLookupKey(idx), idx);
    }
  }

  for (const [lookupKey, idx] of originLookup) {
    if (destLookup.get(lookupKey)?.name !== idx.name) {
      drops.push(new DropIndexCall(collName, idx.keys, schemaIndexToCreateIndexOptions(idx)));
    }
  }

  for (const [lookupKey, idx] of destLookup) {
    if (originLookup.get(lookupKey)?.name !== idx.name) {
      const asWritten =
        writtenDestColl?.indexes.find((written) => written.name === idx.name) ?? idx;
      creates.push(
        new CreateIndexCall(collName, asWritten.keys, schemaIndexToCreateIndexOptions(asWritten)),
      );
    }
  }
  return { collCreates, drops, creates, validatorOps, mutableOptionOps, collDrops, conflicts };
}

function plansChangesTo(policy: ControlPolicy, collectionExists: boolean): boolean {
  switch (policy) {
    case 'managed':
      return true;
    case 'tolerated':
      return !collectionExists;
    default:
      return false;
  }
}

function planValidatorDiffCall(
  collName: string,
  originValidator: MongoSchemaValidator | undefined,
  destValidator: MongoSchemaValidator | undefined,
): OpFactoryCall | undefined {
  if (validatorsEqual(originValidator, destValidator)) return undefined;

  if (destValidator) {
    return new CollModCall(
      collName,
      {
        validator: { $jsonSchema: destValidator.jsonSchema },
        validationLevel: destValidator.validationLevel,
        validationAction: destValidator.validationAction,
      },
      {
        id: `validator.${collName}.${originValidator ? 'update' : 'add'}`,
        label: originValidator
          ? validatorUpdateLabel(collName, originValidator, destValidator)
          : `Add validator on ${collName}`,
        operationClass: 'widening',
        checkDocuments: true,
      },
    );
  }

  return new CollModCall(
    collName,
    {
      validator: {},
      validationLevel: 'strict',
      validationAction: 'error',
    },
    {
      id: `validator.${collName}.remove`,
      label: `Remove validator on ${collName}`,
      operationClass: 'widening',
    },
  );
}

function planMutableOptionsDiffCall(
  collName: string,
  origin: MongoSchemaCollectionOptions | undefined,
  dest: MongoSchemaCollectionOptions | undefined,
): OpFactoryCall | undefined {
  const originCSPPI = reportedOptions(origin).changeStreamPreAndPostImages;
  const destCSPPI = reportedOptions(dest).changeStreamPreAndPostImages;
  if (deepEqual(originCSPPI, destCSPPI)) return undefined;

  const desiredCSPPI = destCSPPI ?? { enabled: false };
  return new CollModCall(
    collName,
    {
      changeStreamPreAndPostImages: desiredCSPPI,
    },
    {
      id: `options.${collName}.update`,
      label: `Update mutable options on ${collName}`,
      operationClass: 'widening',
    },
  );
}

/** The schemas a plan compares one collection in: the origin, the destination in the form the diff pairs indexes in, and the destination as the contract writes it. */
export interface CollectionPlanSchemas {
  readonly origin: MongoSchemaIR;
  readonly destination: MongoSchemaIR;
  readonly writtenDestination: MongoSchemaIR;
}

function withIndexesOf(schema: MongoSchemaIR, indexesFrom: MongoSchemaIR): MongoSchemaIR {
  return new MongoSchemaIR(
    schema.collections.map(
      (collection) =>
        new MongoSchemaCollection({
          name: collection.name,
          indexes: indexesFrom.collection(collection.name)?.indexes ?? collection.indexes,
          ...ifDefined('validator', collection.validator),
          ...ifDefined('options', collection.options),
        }),
    ),
    { fromDatabase: schema.fromDatabase },
  );
}

/**
 * The origin and destination with indexes the planner can pair by content. A database reports a text index's keys as `_fts` and `_ftsx` and fills in its weights and languages and a collation's unwritten fields, so the indexes of a database origin are compared as the verifier compares them. A contract origin is compared exactly.
 */
function comparableIndexes(
  origin: MongoSchemaIR,
  destination: MongoSchemaIR,
  fromDatabase: boolean,
): { readonly origin: MongoSchemaIR; readonly destination: MongoSchemaIR } {
  if (!fromDatabase) return { origin, destination };
  const canonical = canonicalizeSchemasForVerification(origin, destination);
  return {
    origin: withIndexesOf(origin, canonical.live),
    destination: withIndexesOf(destination, canonical.expected),
  };
}

/** The schemas a plan compares its collections in, from the schema it starts from and its destination contract. */
export function collectionPlanSchemasOf(
  origin: MongoSchemaIR,
  contract: MongoContract,
): CollectionPlanSchemas {
  const writtenDestination = contractToMongoSchemaIR(contract);
  return {
    ...comparableIndexes(origin, writtenDestination, origin.fromDatabase),
    writtenDestination,
  };
}

/**
 * What a plan writes for one collection: its calls, or, when the collection's control policy
 * leaves its changes out of the plan, the calls it leaves out and that policy.
 */
export type CollectionPlan =
  | { readonly kind: 'planned'; readonly diff: CollectionDiff }
  | {
      readonly kind: 'leftOut';
      readonly calls: readonly OpFactoryCall[];
      readonly control: CollectionControl;
    };

/** The contracts a plan goes between, and the collections it finds under a new name. */
export interface PlanContracts {
  readonly contract: MongoContract;
  readonly fromContract: Contract | null;
  /** The new name of each collection of `fromContract` that the plan renames or that was renamed by hand, by its old name. */
  readonly renamedCollections: ReadonlyMap<string, string>;
}

/** A value that differs from the signed contract's, or that belongs to another locale, is there because the collection was created again, so it may be MongoDB's default. */
function statedCollationKeysOf(
  collection: string,
  origin: MongoSchemaIR,
  { fromContract, renamedCollections }: PlanContracts,
): readonly string[] {
  if (fromContract === null) return [];
  const [oldName = collection] =
    [...renamedCollections].find(([, newName]) => newName === collection) ?? [];
  const stated = declaredCollection(fromContract, oldName)?.options?.collation;
  const reported = origin.collection(collection)?.options?.collation;
  if (stated === undefined || reported === undefined || stated.locale !== reported.locale) {
    return [];
  }
  return Object.entries(stated)
    .filter(([key, value]) => Reflect.get(reported, key) === value)
    .map(([key]) => key);
}

export function collectionPlanOf(
  collection: string,
  schemas: CollectionPlanSchemas,
  contracts: PlanContracts,
): CollectionPlan {
  const origin = schemas.origin.collection(collection);
  const diff = planCollectionDiff(
    collection,
    origin,
    schemas.destination.collection(collection),
    schemas.writtenDestination.collection(collection),
    {
      fromDatabase: schemas.origin.fromDatabase,
      statedCollationKeys: statedCollationKeysOf(collection, schemas.origin, contracts),
    },
  );
  const control = collectionControlOf(contracts.contract, contracts.fromContract, collection);
  return plansChangesTo(control.policy, origin !== undefined)
    ? { kind: 'planned', diff }
    : { kind: 'leftOut', calls: callsOf(diff), control };
}

/** The schema with collection `from` under the name `to`. */
export function renameInSchema(schema: MongoSchemaIR, from: string, to: string): MongoSchemaIR {
  return new MongoSchemaIR(
    schema.collections.map((collection) =>
      collection.name === from
        ? new MongoSchemaCollection({
            name: to,
            indexes: collection.indexes,
            ...(collection.validator === undefined ? {} : { validator: collection.validator }),
            ...(collection.options === undefined ? {} : { options: collection.options }),
          })
        : collection,
    ),
    { fromDatabase: schema.fromDatabase },
  );
}
