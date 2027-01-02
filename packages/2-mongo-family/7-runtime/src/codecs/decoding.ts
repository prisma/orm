import type { JsonValue } from '@internal/contract/types';
import type { CodecCallContext } from '@internal/framework-components/codec';
import { runtimeError } from '@internal/framework-components/runtime';
import type { MongoCodec } from '@internal/mongo-codec';
import { isMongoDataType } from '@internal/mongo-contract/data-type';
import type {
  MongoCodecLookup,
  MongoFieldShape,
  MongoRelationField,
  MongoRequiredRelation,
  MongoResultShape,
} from '@internal/mongo-query-ast/execution';
import { bsonClassTag } from '@internal/mongo-value';
import { assertDefined } from '@internal/utils/assertions';
import { canonicalStringify } from '@internal/utils/canonical-stringify';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError, isInvariantError } from '@internal/utils/invariant-error';
import { isStructuredError, type NextAction } from '@internal/utils/structured-error';
import { counted } from '@internal/utils/text';

const DOCUMENT_ID_LIMIT = 100;

function truncate(text: string): string {
  return text.length > DOCUMENT_ID_LIMIT ? `${text.substring(0, DOCUMENT_ID_LIMIT)}...` : text;
}

/**
 * JSON text of an `_id` that is no string, using each BSON class's own JSON form (a `Date` as ISO text), or `String(id)` for one that JSON cannot write.
 */
function textOfDocumentId(id: unknown): string {
  try {
    return truncate(
      JSON.stringify(id, (_key, value: unknown) =>
        typeof value === 'bigint' ? `${value}n` : value,
      ),
    );
  } catch {
    return truncate(String(id));
  }
}

function hasHexString(value: object): value is { toHexString(): string } {
  return 'toHexString' in value && typeof value.toHexString === 'function';
}

/** The type and size of a stored value that a codec refused, and never the value, which can be personal data. */
function describeWireValue(wire: unknown): string {
  if (typeof wire === 'string') return `string of ${counted(wire.length, 'character')}`;
  if (typeof wire !== 'object') return typeof wire;
  if (wire === null) return 'null';
  if (Array.isArray(wire)) return `array of ${counted(wire.length, 'element')}`;
  if (wire instanceof Uint8Array) return `binary data of ${counted(wire.length, 'byte')}`;
  if (isDocument(wire)) return `document with ${counted(Object.keys(wire).length, 'key')}`;
  return bsonClassTag(wire) ?? wire.constructor.name;
}

function describeDocumentId(id: unknown): string | undefined {
  if (id === undefined) return undefined;
  if (typeof id === 'string') return JSON.stringify(id);
  if (typeof id === 'object' && id !== null && hasHexString(id)) return id.toHexString();
  return textOfDocumentId(id);
}

/** What the command that returned a document did with it. */
export type ReturningCommand = 'read' | 'insert' | 'write' | 'delete';

/** The stored document that holds a field: what a decode failure says about it, and what decides which repair to suggest. */
interface DocumentLocation {
  readonly collection: string;
  /** The `_id` as it is stored, or `undefined` when the returned document has none. */
  readonly storedId: unknown;
  /** How the `_id` is read, or `undefined` when the shape says nothing about it. */
  readonly idShape: MongoFieldShape | undefined;
  /** Whether `include` joined it into the document that was read. */
  readonly included: boolean;
  readonly returnedBy: ReturningCommand;
}

const REPAIR_FIELD: NextAction = {
  kind: 'user-choice',
  label: 'Repair the field in the stored document',
};
const FIND_DOCUMENT: NextAction = {
  kind: 'user-choice',
  label:
    'Find the document, whose _id is not shown because it cannot be decoded: filter the collection by the BSON type of the _id, with $type',
  reason:
    'Look for a type that the field does not store. If every _id has the right type, compare the values: a UUID and other binary data have the same type, and so can a number that the field holds and one outside its range.',
};
const REPLACE_DOCUMENT: NextAction = {
  kind: 'user-choice',
  label:
    'Write a new document with the right _id in place of the stored one, because MongoDB cannot change an _id',
};
const CHANGE_TYPE: NextAction = {
  kind: 'edit-file',
  label: 'Change the type of the field in the schema to one that holds what is stored',
};
const LEAVE_OUT_FIELD: NextAction = {
  kind: 'edit-file',
  label:
    'Leave the field out of the result: with select on the ORM client, or with project in a pipeline',
};
/** For the ORM client's writes, and the pipeline builder's `findOneAndUpdate` and `findOneAndDelete`, which can't leave out a field themselves. */
const LEAVE_OUT_OF_WRITE: NextAction = {
  kind: 'edit-file',
  label:
    'For later writes, use the ORM client, with select to leave the field out of the returned document',
};
const REPAIR_INCLUDED: NextAction = {
  kind: 'user-choice',
  label: 'Repair the field in the included document, in its own collection',
};
const LEAVE_OUT_INCLUDE: NextAction = {
  kind: 'edit-file',
  label: 'Leave the include out of the read',
};

/** For one document where a list belongs. It can be stored like that, or a pipeline can have created it where the list is missing, and the read cannot tell. */
const ONE_DOCUMENT_FOR_LIST: readonly NextAction[] = [
  {
    kind: 'edit-file',
    label:
      "If a pipeline writes to a key inside the list with addFields, filter out the documents where the list is missing or null before that stage, for example with MongoFieldFilter.neq('<list>', null)",
    reason:
      'Where the list is missing or null, MongoDB creates one document in its place. A filter with exists() keeps the documents that store null.',
  },
  {
    kind: 'user-choice',
    label: 'If the stored document holds a single document there, store it as a list',
  },
  LEAVE_OUT_FIELD,
];

/** Whether `path`, which begins at the document, leads to its `_id` or into it. */
function isInDocumentId(path: string): boolean {
  return path === '_id' || path.startsWith('_id.');
}

function nextActionsFor(
  { included, returnedBy }: DocumentLocation,
  path: string,
): readonly NextAction[] {
  const isDocumentId = isInDocumentId(path);
  const repair = isDocumentId ? REPLACE_DOCUMENT : REPAIR_FIELD;
  if (included) return [isDocumentId ? REPLACE_DOCUMENT : REPAIR_INCLUDED, LEAVE_OUT_INCLUDE];
  switch (returnedBy) {
    case 'read':
      return [repair, CHANGE_TYPE, LEAVE_OUT_FIELD];
    case 'insert':
    case 'write':
      return [repair, CHANGE_TYPE, LEAVE_OUT_OF_WRITE];
    case 'delete':
      return [CHANGE_TYPE, LEAVE_OUT_OF_WRITE];
  }
}

const NUMBER_TYPES: ReadonlySet<string> = new Set(['int', 'long', 'double', 'decimal']);

const COMPARE_TYPES: NextAction = {
  kind: 'edit-file',
  label:
    'If the include fails for every document, compare the types of the two fields of the relation: of values of different types, only numbers can be equal',
};

const OTHER_MODEL_HINT =
  ' If other models share this collection, this may be a document of one of them, which is not damaged.';

/** What the types of the two fields say about a relation that found no document. `isHopeless` means that no document can ever match. */
function adviceOnTypes(
  { keyFields, relatedModel, referencedFields }: MongoRequiredRelation,
  registry: MongoCodecLookup,
): { readonly isHopeless: boolean; readonly action: NextAction } | undefined {
  let isCertain = true;
  for (const [index, key] of keyFields.entries()) {
    const referenced = referencedFields[index];
    const keyTypes = comparedTypes(key, registry);
    const referencedTypes = comparedTypes(referenced, registry);
    if (referenced === undefined || keyTypes === undefined || referencedTypes === undefined) {
      isCertain = false;
      continue;
    }
    if (keyTypes.some((type) => referencedTypes.includes(type))) continue;
    return {
      isHopeless: true,
      action: {
        kind: 'edit-file',
        label: `Give ${key.name} and the ${referenced.name} of ${relatedModel} the same type, in the schema and in the stored documents. One is stored as ${keyTypes.join(' or ')} and the other as ${referencedTypes.join(' or ')}, which are never equal, so this include fails for every document`,
      },
    };
  }
  return isCertain ? undefined : { isHopeless: false, action: COMPARE_TYPES };
}

/** The BSON types that a field is stored as, where MongoDB compares all numbers by value. Undefined if they are not known, or if one is a list, because `$lookup` compares its elements. */
function comparedTypes(
  field: MongoRelationField | undefined,
  registry: MongoCodecLookup,
): readonly string[] | undefined {
  const dataType = field?.codecId === undefined ? undefined : registry.get(field.codecId)?.dataType;
  if (dataType === undefined || !isMongoDataType(dataType)) return undefined;
  const { bsonTypes } = dataType.mongo;
  if (bsonTypes.length === 0 || bsonTypes.includes('array')) return undefined;
  return [...new Set(bsonTypes.map((type) => (NUMBER_TYPES.has(type) ? 'number' : type)))];
}

/** The error for the document at `location` when its required relation was included and the related document does not exist. Its `path` is the stored name of the field that holds the key, because the document has no field for the relation itself. */
function missingRelatedFailure(
  location: DocumentLocation,
  requiredRelation: MongoRequiredRelation,
  registry: MongoCodecLookup,
) {
  const { relation, relatedModel } = requiredRelation;
  const [firstKey] = requiredRelation.keyFields;
  assertDefined(firstKey, `Required relation ${relation} has a key field`);
  const keyFields = requiredRelation.keyFields.map(({ name }) => name);
  const referencedFields = requiredRelation.referencedFields.map(({ name }) => name);
  const key = keyFields.join(' and ');
  const referenced = referencedFields.join(' and ');
  const { collection, idShape, storedId } = location;
  const documentId = describeDocumentId(storedId);
  const ofDocument =
    documentId === undefined ? ' of a document' : ` of the document with _id ${documentId}`;
  const addId: NextAction = {
    kind: 'edit-file',
    label: 'To learn which document it is, add its id to the select and read again',
  };
  const onTypes = adviceOnTypes(requiredRelation, registry);
  const repairs: readonly NextAction[] = [
    ...(idShape === undefined ? [addId] : []),
    {
      kind: 'edit-file',
      label: `If the ${relatedModel} may be gone, declare relation ${relation} optional: with ? in a Prisma schema, or with optional: true in TypeScript. It then reads as null`,
    },
    {
      kind: 'user-choice',
      label: requiredRelation.keyFields.some(({ storedName }) => isInDocumentId(storedName))
        ? `Repair the data: store the ${relatedModel} that belongs to the document, or delete the document`
        : `Repair the data: restore the ${relatedModel}, set ${key} to the ${referenced} of the right ${relatedModel}, or delete the document`,
    },
  ];
  const nextActions = onTypes?.isHopeless
    ? [onTypes.action, LEAVE_OUT_INCLUDE]
    : [...repairs, LEAVE_OUT_INCLUDE, ...(onTypes === undefined ? [] : [onTypes.action])];
  return Object.assign(
    runtimeError(
      'RUNTIME.DECODE_FAILED',
      `Failed to include relation ${relation}${ofDocument} in collection '${collection}': the relation is required, and there is no ${relatedModel} whose ${referenced} equals the document's ${key}. If other models share collection '${collection}', this may be a document of one of them, which needs no ${relatedModel}.`,
      {
        collection,
        path: firstKey.storedName,
        ...ifDefined('documentId', documentId),
        relation,
        keyFields,
        relatedModel,
        referencedFields,
      },
    ),
    { nextActions },
  );
}

/** Why a field cannot be decoded. `decodeMongoRow` makes the error of it only at the end, because to learn whether the error may show the `_id`, the `_id` has to be decoded. */
class Refusal {
  constructor(
    readonly location: DocumentLocation,
    readonly path: string,
    /** Follows directly on the name of the collection, so it begins with a colon or a space. It must not contain the stored value. */
    readonly problem: string,
    readonly more: {
      readonly codecDetails?: Readonly<Record<string, unknown>>;
      /** Replace the general ones. */
      readonly nextActions?: readonly NextAction[] | undefined;
      readonly cause?: unknown;
    } = {},
  ) {}
}

/** `documentId` is `undefined` when the document has no `_id`, or when its `_id` cannot be decoded, which `isIdRefused` says. */
function decodeFailure(
  { location, path, problem, more }: Refusal,
  documentId: string | undefined,
  isIdRefused: boolean,
): Error {
  const { collection, returnedBy } = location;
  const general = nextActionsFor(location, path);
  // MongoDB cannot change an `_id`, so of a codec's own advice only the links hold for it.
  const repair = isInDocumentId(path)
    ? [...general, ...(more.nextActions ?? []).filter(({ kind }) => kind === 'open-url')]
    : (more.nextActions ?? general);
  const nextActions = isIdRefused && returnedBy !== 'delete' ? [FIND_DOCUMENT, ...repair] : repair;
  const ofRefusedId =
    isIdRefused && !isInDocumentId(path) ? ' of a document whose _id cannot be decoded either' : '';
  const ofDocument =
    documentId === undefined ? ofRefusedId : ` of the document with _id ${documentId}`;
  const sentence = /[.!?]$/.test(problem) ? problem : `${problem}.`;
  // A document that is gone needs no repair, and one that was just written is of this model.
  const otherModel = returnedBy === 'delete' || returnedBy === 'insert' ? '' : OTHER_MODEL_HINT;
  return Object.assign(
    runtimeError(
      'RUNTIME.DECODE_FAILED',
      `Failed to decode field ${path}${ofDocument} in collection '${collection}'${sentence}${otherModel}`,
      { ...more.codecDetails, collection, path, ...ifDefined('documentId', documentId) },
    ),
    { nextActions, ...ifDefined('cause', more.cause) },
  );
}

/**
 * What to throw for `error`, which a codec threw. Its own structured `RUNTIME.DECODE_FAILED` keeps its message, details and next actions, because a structured error is safe to pass on (ADR 239). Any other structured envelope (a dotted `code`, per `isStructuredError`) and an `InvariantError` are thrown unchanged. Everything else can hold the stored value in its message, so it is only the `cause`.
 */
function codecRefusal(
  error: unknown,
  location: DocumentLocation,
  path: string,
  codec: string,
  wireValue: unknown,
): unknown {
  if (isInvariantError(error)) return error;
  const structured = isStructuredError(error) ? error : undefined;
  if (structured !== undefined && structured.code !== 'RUNTIME.DECODE_FAILED') return error;
  const wirePreview = describeWireValue(wireValue);
  const message = structured?.message ?? `the codec refused the stored value (${wirePreview})`;
  // Only the runtime knows `documentId` and `write`. If it leaves one out, the codec's value must not appear in its place.
  const { documentId: _documentId, write: _write, ...codecDetails } = structured?.meta ?? {};
  return new Refusal(location, path, ` with codec '${codec}': ${message}`, {
    codecDetails: { ...codecDetails, codec, wirePreview },
    nextActions: structured?.nextActions,
    cause: error,
  });
}

/** Whether the codec stores `null` as a value of its type, as those of `Json` and `Bson` do. */
function typeHoldsNull({ dataType }: MongoCodec<string>): boolean {
  if (!isMongoDataType(dataType)) return false;
  const { bsonTypes } = dataType.mongo;
  return bsonTypes.length === 0 || bsonTypes.includes('null');
}

/** Whether `value` is one of `members` by the equality of its data type, which can count `1.5` and `1.50` as one value. Throws when the data type does not hold `value`. */
function isMember(
  value: unknown,
  members: readonly JsonValue[],
  codec: MongoCodec<string>,
): boolean {
  const { dataType } = codec;
  const stored = dataType.toContract(codec.toDataTypeValue(value));
  if (members.includes(stored)) return true;
  const keyOf = (json: JsonValue) => dataType.equalityKey?.(json) ?? canonicalStringify(json);
  const key = keyOf(stored);
  return members.some((member) => keyOf(member) === key);
}

/** Whether `value` is an embedded document as the driver reads one, rather than a list or an instance of a class such as `Date` or `ObjectId`. */
function isDocument(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === null || Object.getPrototypeOf(prototype) === null;
}

function ownValue(document: Readonly<Record<string, unknown>>, key: string): unknown {
  return Object.hasOwn(document, key) ? document[key] : undefined;
}

function idShapeOf(fields: Readonly<Record<string, MongoFieldShape>>): MongoFieldShape | undefined {
  return Object.hasOwn(fields, '_id') ? fields['_id'] : undefined;
}

function defineOwn(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

/**
 * Decodes a row through the codecs its shape names. A value that the field's type does not hold fails with a `RUNTIME.DECODE_FAILED` that names the collection, the field and the `_id` of the stored document that holds it, when that document carries one that can be decoded. `registry` has every codec that the shape names, because `assertShapeCodecsRegistered` refuses the others before the command is sent. `returnedBy` says what the command that returned the row did with the document. ADR 356.
 */
export async function decodeMongoRow(
  row: unknown,
  shape: MongoResultShape,
  registry: MongoCodecLookup,
  collection: string,
  ctx: CodecCallContext = {},
  returnedBy: ReturningCommand = 'read',
): Promise<unknown> {
  if (shape.kind === 'unknown') {
    return row;
  }
  if (typeof row !== 'object' || row === null) {
    return row;
  }
  const rowObj = blindCast<Record<string, unknown>, 'a non-null object row is a document'>(row);
  const out: Record<string, unknown> = {};
  const tasks: Array<Promise<void>> = [];
  const missingRelated: MongoRequiredRelation[] = [];

  // Queued and not thrown, because the codecs that already run have to be awaited: if one of them failed later, nobody would handle its rejection.
  function fail(
    location: DocumentLocation,
    path: string,
    problem: string,
    nextActions?: readonly NextAction[],
  ): void {
    tasks.push(Promise.reject(new Refusal(location, path, problem, { nextActions })));
  }

  /** Decodes the `_id` once more, which only a read that has failed does. */
  async function isIdRefused({ location, path }: Refusal): Promise<boolean> {
    if (isInDocumentId(path)) return true;
    const { idShape, storedId } = location;
    if (idShape === undefined || storedId === undefined) return false;
    return decodeMongoRow(
      { _id: storedId },
      { kind: 'document', fields: { _id: idShape } },
      registry,
      location.collection,
      ctx,
    ).then(
      () => false,
      () => true,
    );
  }

  function codecOf(codecId: string): MongoCodec<string> {
    const codec = registry.get(codecId);
    if (codec === undefined) {
      throw new InvariantError(
        `Cannot decode the result, because codec '${codecId}' is not registered. The query should have been refused before it was sent.`,
      );
    }
    return codec;
  }

  function assertMember(
    value: unknown,
    members: readonly JsonValue[],
    codec: MongoCodec<string>,
    path: string,
    location: DocumentLocation,
  ): void {
    try {
      if (isMember(value, members, codec)) return;
    } catch (error) {
      if (isInvariantError(error)) throw error;
      // The data type holds every member, so a value that it refuses is none. Its error is left out, because it can hold the value.
    }
    const list = members.map((member) => JSON.stringify(member)).join(', ');
    throw new Refusal(
      location,
      path,
      `: the stored value is not a member of the enum that types the field, whose members are ${list}`,
      { codecDetails: { codec: codec.id } },
    );
  }

  async function decodeLeaf(
    wire: unknown,
    { codecId, members }: Extract<MongoFieldShape, { kind: 'leaf' }>,
    path: string,
    location: DocumentLocation,
    assign: (v: unknown) => void,
  ): Promise<void> {
    const codec = codecOf(codecId);
    let value: unknown;
    try {
      value = await codec.fromWire(wire, ctx);
    } catch (error) {
      throw codecRefusal(error, location, path, codecId, wire);
    }
    if (members !== undefined) assertMember(value, members, codec, path, location);
    assign(value);
  }

  function walkMissingOrNull(
    value: null | undefined,
    fieldShape: Exclude<MongoFieldShape, { kind: 'unknown' }>,
    path: string,
    location: DocumentLocation,
    assign: (v: unknown) => void,
    isElement: boolean,
  ): void {
    if (fieldShape.nullable) {
      assign(null);
      return;
    }
    if (fieldShape.kind === 'array' && fieldShape.whenMissing?.kind === 'empty-list') {
      assign([]);
      return;
    }
    if (fieldShape.kind === 'document' && fieldShape.requiredRelation !== undefined) {
      missingRelated.push(fieldShape.requiredRelation);
      return;
    }
    if (!isElement) {
      const found = value === null ? 'holds null for' : 'has no value for';
      fail(location, path, `: the document ${found} the field, which is required`);
      return;
    }
    if (fieldShape.kind === 'leaf' && typeHoldsNull(codecOf(fieldShape.codecId))) {
      tasks.push(decodeLeaf(null, fieldShape, path, location, assign));
      return;
    }
    fail(location, path, ': the list holds null, and its elements are required');
  }

  function walkField(
    value: unknown,
    fieldShape: MongoFieldShape,
    path: string,
    location: DocumentLocation,
    assign: (v: unknown) => void,
    isElement = false,
  ): void {
    if (fieldShape.kind === 'unknown') {
      assign(value);
      return;
    }
    if (value === null || value === undefined) {
      walkMissingOrNull(value, fieldShape, path, location, assign, isElement);
      return;
    }
    switch (fieldShape.kind) {
      case 'leaf':
        tasks.push(decodeLeaf(value, fieldShape, path, location, assign));
        return;
      case 'document': {
        if (!isDocument(value)) {
          const found = Array.isArray(value) ? 'a list' : 'a single value';
          fail(location, path, `: ${found} is stored where an embedded document belongs`);
          return;
        }
        // Pre-seed with a shallow copy so unshaped subdocument keys
        // round-trip verbatim. Subsequent walkField assignments overwrite
        // shaped keys with their decoded values. Mirrors the top-level
        // pass-through invariant — the decode path is structurally
        // additive at every nesting depth, not just the root.
        const nested: Record<string, unknown> = { ...value };
        assign(nested);
        const included = fieldShape.collection !== undefined;
        const isStoredDocument = included || fieldShape.row === true;
        const inner = isStoredDocument
          ? {
              collection: fieldShape.collection ?? collection,
              storedId: ownValue(value, '_id'),
              idShape: idShapeOf(fieldShape.fields),
              included,
              returnedBy,
            }
          : location;
        for (const [fk, fShape] of Object.entries(fieldShape.fields)) {
          const fieldPath = isStoredDocument ? fk : `${path}.${fk}`;
          walkField(ownValue(value, fk), fShape, fieldPath, inner, (v) => defineOwn(nested, fk, v));
        }
        return;
      }
      case 'array': {
        if (!Array.isArray(value)) {
          const canBeCreated = isDocument(value) && returnedBy === 'read' && !location.included;
          fail(
            location,
            path,
            ': the document has a single value where a list belongs',
            canBeCreated ? ONE_DOCUMENT_FOR_LIST : undefined,
          );
          return;
        }
        const arr: unknown[] = [];
        assign(arr);
        for (let i = 0; i < value.length; i++) {
          const assignElement = (v: unknown) => {
            arr[i] = v;
          };
          walkField(value[i], fieldShape.element, `${path}.${i}`, location, assignElement, true);
        }
        return;
      }
    }
    // The switch above is exhaustive over `MongoFieldShape['kind']`. The
    // `satisfies never` below is a compile-time guard that fails if a new
    // variant is added without a corresponding arm.
    /* v8 ignore start */
    fieldShape satisfies never;
    /* v8 ignore stop */
  }

  const location: DocumentLocation = {
    collection,
    storedId: ownValue(rowObj, '_id'),
    idShape: idShapeOf(shape.fields),
    included: false,
    returnedBy,
  };
  for (const [k, fShape] of Object.entries(shape.fields)) {
    walkField(ownValue(rowObj, k), fShape, k, location, (v) => defineOwn(out, k, v));
  }

  // Pass through any row fields the shape does not describe. The shape is a
  // partial, lane-vouched description of what the runtime knows how to decode;
  // fields outside that description (e.g. polymorphic variant fields the base
  // model's shape doesn't enumerate, sidecar fields a future schema migration
  // adds) round-trip verbatim. Drop semantics belongs to explicit projection
  // (`select` / `$project`), not to the structural decode path.
  for (const k of Object.keys(rowObj)) {
    if (!Object.hasOwn(shape.fields, k)) {
      defineOwn(out, k, rowObj[k]);
    }
  }

  try {
    await Promise.all(tasks);
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    const isRefused = await isIdRefused(error);
    const documentId = isRefused ? undefined : describeDocumentId(error.location.storedId);
    throw decodeFailure(error, documentId, isRefused);
  }
  // Checked last, because a missing or wrong key also finds no related document, and then the error should be about the key.
  const [firstMissing] = missingRelated;
  if (firstMissing !== undefined) throw missingRelatedFailure(location, firstMissing, registry);
  return out;
}
