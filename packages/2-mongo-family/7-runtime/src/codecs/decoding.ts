import type { JsonValue } from '@internal/contract/types';
import type { CodecCallContext } from '@internal/framework-components/codec';
import { runtimeError } from '@internal/framework-components/runtime';
import type { MongoCodec } from '@internal/mongo-codec';
import { isMongoDataType } from '@internal/mongo-contract/data-type';
import type {
  MongoCodecLookup,
  MongoFieldShape,
  MongoResultShape,
} from '@internal/mongo-query-ast/execution';
import { bsonClassTag } from '@internal/mongo-value';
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

/** What a decode failure says about the stored document that holds the field: its collection and `_id`, and what decides which repair to suggest. */
interface DocumentLocation {
  readonly collection: string;
  /** `undefined` when the returned document has no `_id`. */
  readonly documentId: string | undefined;
  /** Whether `include` joined it into the document that was read. */
  readonly included: boolean;
  readonly returnedBy: ReturningCommand;
}

const REPAIR_FIELD: NextAction = {
  kind: 'user-choice',
  label: 'Repair the field in the stored document',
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
    kind: 'user-choice',
    label: 'Store a list in the field: with what it holds now, or an empty one if it holds nothing',
  },
  {
    kind: 'edit-file',
    label:
      'If a pipeline writes to a key inside the list with addFields, filter out the documents without the list before that stage',
    reason: 'Where the list is missing, MongoDB creates one document in its place.',
  },
  LEAVE_OUT_FIELD,
];

function nextActionsFor(
  { included, returnedBy }: DocumentLocation,
  path: string,
): readonly NextAction[] {
  const isDocumentId = path === '_id';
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

/** The failure to decode the field at `path` of the document at `location`. `problem` follows directly on the name of the collection, so it begins with a colon or a space. It must not contain the stored value, except where it quotes the message of a codec. */
function decodeFailure(
  location: DocumentLocation,
  path: string,
  problem: string,
  codecDetails: Readonly<Record<string, unknown>> = {},
  ownActions?: readonly NextAction[],
): Error {
  const { collection, documentId, returnedBy } = location;
  const general = nextActionsFor(location, path);
  // MongoDB cannot change an `_id`, so of a codec's own advice only the links hold for it.
  const nextActions =
    path === '_id'
      ? [...general, ...(ownActions ?? []).filter(({ kind }) => kind === 'open-url')]
      : (ownActions ?? general);
  const ofDocument = documentId === undefined ? '' : ` of the document with _id ${documentId}`;
  const sentence = /[.!?]$/.test(problem) ? problem : `${problem}.`;
  // A document that is gone needs no repair, and one that was just written is of this model.
  const otherModel =
    returnedBy === 'delete' || returnedBy === 'insert'
      ? ''
      : ' If other models share this collection, this may be a document of one of them, which is not damaged.';
  return Object.assign(
    runtimeError(
      'RUNTIME.DECODE_FAILED',
      `Failed to decode field ${path}${ofDocument} in collection '${collection}'${sentence}${otherModel}`,
      { ...codecDetails, collection, path, ...ifDefined('documentId', documentId) },
    ),
    { nextActions },
  );
}

/**
 * A codec's own `RUNTIME.DECODE_FAILED` keeps its code, its details and, except for an `_id`, its next actions, with the document and the field added; any other structured envelope (a dotted `code`, per `isStructuredError`) and an `InvariantError` are returned unchanged; everything else is wrapped in a `RUNTIME.DECODE_FAILED` envelope. The original error is the `cause`.
 */
function codecFailure(
  error: unknown,
  location: DocumentLocation,
  path: string,
  codec: string,
  wireValue: unknown,
): unknown {
  if (isInvariantError(error)) return error;
  const structured = isStructuredError(error) ? error : undefined;
  if (structured !== undefined && structured.code !== 'RUNTIME.DECODE_FAILED') return error;
  const message = error instanceof Error ? error.message : String(error);
  // Only the runtime knows `documentId` and `write`. If it leaves one out, the codec's value must not appear in its place.
  const { documentId: _documentId, write: _write, ...codecDetails } = structured?.meta ?? {};
  const failure = decodeFailure(
    location,
    path,
    ` with codec '${codec}': ${message}`,
    { ...codecDetails, codec, wirePreview: describeWireValue(wireValue) },
    structured?.nextActions,
  );
  failure.cause = error;
  return failure;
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

function defineOwn(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

/**
 * Decodes a row through the codecs its shape names. A value that the field's type does not hold fails with a `RUNTIME.DECODE_FAILED` that names the collection, the field and the `_id` of the stored document that holds it, when that document carries one. `registry` has every codec that the shape names, because `assertShapeCodecsRegistered` refuses the others before the command is sent. `returnedBy` says what the command that returned the row did with the document. ADR 356.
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

  // Queued and not thrown, because the codecs that already run have to be awaited: if one of them failed later, nobody would handle its rejection.
  function fail(
    location: DocumentLocation,
    path: string,
    problem: string,
    nextActions?: readonly NextAction[],
  ): void {
    tasks.push(Promise.reject(decodeFailure(location, path, problem, {}, nextActions)));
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
    throw decodeFailure(
      location,
      path,
      `: the stored value is not a member of the enum that types the field, whose members are ${list}`,
      { codec: codec.id },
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
      throw codecFailure(error, location, path, codecId, wire);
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
              documentId: describeDocumentId(ownValue(value, '_id')),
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

  const documentId = describeDocumentId(rowObj['_id']);
  const location: DocumentLocation = { collection, documentId, included: false, returnedBy };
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

  await Promise.all(tasks);
  return out;
}
