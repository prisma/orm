import type { JsonValue } from '@internal/contract/types';
import type { CodecCallContext } from '@internal/framework-components/codec';
import {
  isRuntimeError,
  type RuntimeErrorEnvelope,
  runtimeError,
} from '@internal/framework-components/runtime';
import type { MongoCodec } from '@internal/mongo-codec';
import { isMongoDataType } from '@internal/mongo-contract/data-type';
import { shapeCodecMissing } from '@internal/mongo-query-ast/document-reads';
import type {
  MongoCodecLookup,
  MongoDecodeFailureReason,
  MongoFieldShape,
  MongoResultShape,
} from '@internal/mongo-query-ast/execution';
import { canonicalStringify } from '@internal/utils/canonical-stringify';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { isInvariantError } from '@internal/utils/invariant-error';
import { isStructuredError } from '@internal/utils/structured-error';

const WIRE_PREVIEW_LIMIT = 100;

function truncate(text: string): string {
  return text.length > WIRE_PREVIEW_LIMIT ? `${text.substring(0, WIRE_PREVIEW_LIMIT)}...` : text;
}

/**
 * JSON text of the wire value, using each BSON class's own JSON form (an `ObjectId` as its hex string, a `Date` as ISO text), or `String(value)` when it has none.
 */
function previewWireValue(wireValue: unknown): string {
  if (typeof wireValue === 'string') return truncate(wireValue);
  try {
    const json = JSON.stringify(wireValue, (_key, value: unknown) =>
      typeof value === 'bigint' ? `${value}n` : value,
    );
    return truncate(json ?? String(wireValue));
  } catch {
    return truncate(String(wireValue));
  }
}

function hasHexString(value: object): value is { toHexString(): string } {
  return 'toHexString' in value && typeof value.toHexString === 'function';
}

function describeDocumentId(id: unknown): string | undefined {
  if (id === undefined) return undefined;
  if (typeof id === 'string') return JSON.stringify(id);
  if (typeof id === 'object' && id !== null && hasHexString(id)) return id.toHexString();
  return previewWireValue(id);
}

/** The stored document a field is read from, as a decode failure names it. */
interface DocumentLocation {
  readonly collection: string;
  /** The `_id` as the driver read it; `undefined` when the row has none. */
  readonly id: unknown;
  readonly otherModels: readonly string[];
  /** The included relation the field is inside, if any, and the collection that stores its documents. */
  readonly relation: { readonly name: string; readonly collection: string } | undefined;
  /** What has become of the document when the command that returned it deletes it. */
  readonly deleted: 'applied' | 'in-transaction' | undefined;
}

const REPAIR =
  'Repair the stored value, change the type of the field to one that holds it, or leave the field out of the read. db.raw reads the document as it is stored.';

const DELETED = 'The document is deleted, so there is nothing to repair.';

function adviceFor({ collection, otherModels, relation, deleted }: DocumentLocation): string {
  if (relation !== undefined) {
    return `The value is in a document of collection '${relation.collection}', which the relation '${relation.name}' refers to, not in this one. Read '${relation.collection}' itself to find it and repair it, or leave the relation out of the read.`;
  }
  // In a transaction the runtime's sentence on the write says what decides: the commit.
  const fate = deleted === 'applied' ? DELETED : '';
  if (otherModels.length === 0) return deleted ? fate : REPAIR;
  const mixed = `Collection '${collection}' also stores ${otherModels.join(', ')}, and nothing tells their documents apart, so the document may be one of those.`;
  if (deleted) {
    return `${fate} ${mixed} Delete documents of this model with a filter that only its own documents match, give the models a discriminator, or store them in separate collections.`;
  }
  return `${mixed} Read this model with a filter that only its own documents match, give the models a discriminator, or store them in separate collections. If the document is of this model: ${REPAIR}`;
}

function listOf(members: readonly JsonValue[]): string {
  const described = members.map((member) => JSON.stringify(member));
  return described.length > 1
    ? `${described.slice(0, -1).join(', ')} and ${described.at(-1)}`
    : described.join('');
}

function decodeFailure(
  reason: MongoDecodeFailureReason,
  location: DocumentLocation,
  path: string,
  detail: string,
  meta: Readonly<Record<string, unknown>> = {},
): RuntimeErrorEnvelope {
  const { collection } = location;
  const documentId = describeDocumentId(location.id);
  const document = documentId === undefined ? '' : ` of the document with _id ${documentId}`;
  const sentence = /[.!?]$/.test(detail) ? detail : `${detail}.`;
  return runtimeError(
    'RUNTIME.DECODE_FAILED',
    `Failed to decode field ${path}${document} in collection '${collection}'${sentence} ${adviceFor(location).trim()}`.trim(),
    { ...meta, reason, collection, path, ...ifDefined('documentId', documentId) },
  );
}

/**
 * A codec's own `RUNTIME.DECODE_FAILED` keeps its code and details, with the location added; any other structured envelope (a dotted `code`, per `isStructuredError`) and an `InvariantError` are returned unchanged; everything else becomes the cause of a `RUNTIME.DECODE_FAILED`.
 */
function valueRefused(
  error: unknown,
  location: DocumentLocation,
  path: string,
  codecId: string,
  wireValue: unknown,
): unknown {
  if (isInvariantError(error)) return error;
  if (isStructuredError(error) && error.code !== 'RUNTIME.DECODE_FAILED') return error;
  const message = error instanceof Error ? error.message : String(error);
  const failure = decodeFailure(
    'value-refused',
    location,
    path,
    ` with codec '${codecId}': ${message}`,
    {
      ...(isStructuredError(error) ? error.meta : undefined),
      ...(isRuntimeError(error) ? error.details : undefined),
      codec: codecId,
      wirePreview: previewWireValue(wireValue),
    },
  );
  failure.cause = error;
  return failure;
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

/** Whether `value` is an embedded document as the driver reads one, rather than a list or an instance of a class such as `Date` or `ObjectId`. */
function isDocument(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === null || Object.getPrototypeOf(prototype) === null;
}

/** Whether the codec stores `null` as a value of its type, as `Json` and `Bson` do. */
function holdsNull({ dataType }: MongoCodec<string>): boolean {
  if (!isMongoDataType(dataType)) return false;
  const { bsonTypes } = dataType.mongo;
  return bsonTypes.length === 0 || bsonTypes.includes('null');
}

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

/**
 * Decodes a row through the codecs its shape names. A value the field's type does not hold fails with a `RUNTIME.DECODE_FAILED` that names the collection, the field and the `_id` of the document when the row carries one; inside a document shape marked `row`, that document's `_id` and the field's path from it. For a field of an included relation they are still those of the document that was read, and the path starts with the relation. `deleted` says that the command which returned the row deletes the document, at once or when its transaction commits. ADR 356.
 */
export async function decodeMongoRow(
  row: unknown,
  shape: MongoResultShape,
  registry: MongoCodecLookup,
  collection: string,
  ctx: CodecCallContext = {},
  { deleted }: { readonly deleted?: 'applied' | 'in-transaction' | undefined } = {},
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

  // A failure joins the codecs' own, so that a codec that fails too never rejects unobserved.
  function fail(error: unknown): void {
    tasks.push(Promise.reject(error));
  }

  function codecOf(codecId: string, path: string): MongoCodec<string> | undefined {
    const codec = registry.get(codecId);
    if (codec === undefined) fail(shapeCodecMissing(codecId, collection, path));
    return codec;
  }

  function scheduleLeaf(
    path: string,
    location: DocumentLocation,
    { codecId, members }: Extract<MongoFieldShape, { kind: 'leaf' }>,
    codec: MongoCodec<string>,
    wire: unknown,
    assign: (v: unknown) => void,
  ): void {
    tasks.push(
      (async () => {
        let value: unknown;
        try {
          value = await codec.fromWire(wire, ctx);
        } catch (error) {
          throw valueRefused(error, location, path, codecId, wire);
        }
        if (members !== undefined && !isMember(value, members, codec)) {
          const wirePreview = previewWireValue(wire);
          const received = typeof wire === 'string' ? JSON.stringify(wirePreview) : wirePreview;
          throw decodeFailure(
            'not-an-enum-member',
            location,
            path,
            `: ${received} is not a value of the enum that types the field; the values are ${listOf(members)}`,
            { codec: codecId, wirePreview, allowed: members },
          );
        }
        assign(value);
      })(),
    );
  }

  function walkNothing(
    value: null | undefined,
    fieldShape: Exclude<MongoFieldShape, { kind: 'unknown' }>,
    path: string,
    location: DocumentLocation,
    isListMember: boolean,
    assign: (v: unknown) => void,
  ): void {
    if (fieldShape.nullable) {
      assign(null);
      return;
    }
    if (fieldShape.kind === 'array' && fieldShape.whenMissing?.kind === 'empty-list') {
      assign([]);
      return;
    }
    if (isListMember && fieldShape.kind === 'leaf') {
      const codec = codecOf(fieldShape.codecId, path);
      if (codec === undefined) return;
      if (holdsNull(codec)) {
        scheduleLeaf(path, location, fieldShape, codec, null, assign);
        return;
      }
    }
    const codec = fieldShape.kind === 'leaf' ? { codec: fieldShape.codecId } : {};
    fail(
      value === undefined && !isListMember
        ? decodeFailure(
            'missing-value',
            location,
            path,
            ': the document has no value for the field, and the field is required',
            codec,
          )
        : decodeFailure(
            'null-value',
            location,
            path,
            isListMember
              ? ': the list holds null, and its elements are required'
              : ': the document holds null, and the field is required',
            { ...codec, wirePreview: 'null' },
          ),
    );
  }

  function walkField(
    value: unknown,
    fieldShape: MongoFieldShape,
    path: string,
    location: DocumentLocation,
    assign: (v: unknown) => void,
    isListMember = false,
  ): void {
    if (fieldShape.kind === 'unknown') {
      assign(value);
      return;
    }
    if (value === null || value === undefined) {
      walkNothing(value, fieldShape, path, location, isListMember, assign);
      return;
    }
    switch (fieldShape.kind) {
      case 'leaf': {
        const codec = codecOf(fieldShape.codecId, path);
        if (codec !== undefined) scheduleLeaf(path, location, fieldShape, codec, value, assign);
        return;
      }
      case 'document': {
        if (!isDocument(value)) {
          const wirePreview = previewWireValue(value);
          fail(
            decodeFailure(
              'not-a-document',
              location,
              path,
              `: the field holds an embedded document, and ${wirePreview} is stored`,
              { wirePreview },
            ),
          );
          return;
        }
        // Keys the shape does not name stay, so that writing the document back does not lose them.
        const nested: Record<string, unknown> = { ...value };
        assign(nested);
        const { row, relation } = fieldShape;
        const inside: DocumentLocation = {
          ...location,
          ...(row ? { id: value['_id'] } : {}),
          ...(relation === undefined ? {} : { relation }),
        };
        for (const [fk, fShape] of Object.entries(fieldShape.fields)) {
          walkField(ownValue(value, fk), fShape, row ? fk : `${path}.${fk}`, inside, (v) =>
            defineOwn(nested, fk, v),
          );
        }
        return;
      }
      case 'array': {
        if (!Array.isArray(value)) {
          const wirePreview = previewWireValue(value);
          fail(
            decodeFailure(
              'not-a-list',
              location,
              path,
              `: the field holds a list, and ${wirePreview} is stored`,
              { wirePreview },
            ),
          );
          return;
        }
        const arr: unknown[] = new Array(value.length);
        assign(arr);
        for (let i = 0; i < value.length; i++) {
          walkField(
            value[i],
            fieldShape.element,
            `${path}.${i}`,
            location,
            (v) => {
              arr[i] = v;
            },
            true,
          );
        }
        return;
      }
    }
    // A new variant of `MongoFieldShape` without an arm above fails to compile here.
    /* v8 ignore start */
    fieldShape satisfies never;
    /* v8 ignore stop */
  }

  const location: DocumentLocation = {
    collection,
    id: rowObj['_id'],
    otherModels: shape.otherModels ?? [],
    relation: undefined,
    deleted,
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

  await Promise.all(tasks);
  return out;
}
