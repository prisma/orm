import { isRuntimeError, runtimeError } from '@internal/framework-components/runtime';
import type { MongoCodecLookup } from './execution-context';
import type { MongoFieldShape, MongoResultShape } from './result-shape';

/** Refuses a shape that names a codec the client does not have. Call it before the command is sent, so that no write is stored whose result cannot be read. */
export function assertShapeCodecs(
  shape: MongoResultShape,
  codecs: MongoCodecLookup,
  collection: string,
): void {
  function visitFields(
    fields: Readonly<Record<string, MongoFieldShape>>,
    owner: string,
    prefix: string,
  ): void {
    for (const [name, field] of Object.entries(fields)) visit(field, owner, `${prefix}${name}`);
  }
  function visit(field: MongoFieldShape, owner: string, path: string): void {
    if (field.kind === 'array') visit(field.element, owner, path);
    if (field.kind === 'document') {
      const isStoredDocument = field.row === true || field.collection !== undefined;
      visitFields(field.fields, field.collection ?? owner, isStoredDocument ? '' : `${path}.`);
    }
    if (field.kind === 'leaf' && !codecs.has(field.codecId)) {
      const { codecId } = field;
      throw runtimeError(
        'RUNTIME.CODEC_DESCRIPTOR_MISSING',
        `No codec is registered for codecId '${codecId}', which field ${path} in collection '${owner}' uses. Pass the extension that provides the codec to the client.`,
        { codecId, collection: owner, path },
      );
    }
  }
  if (shape.kind === 'document') visitFields(shape.fields, collection, '');
}

/** The failure to decode a document that is read after a write was stored: the same failure, which also says so. Any other error is returned as it is. */
export function decodeFailureAfterWrite(error: unknown): unknown {
  if (!isRuntimeError(error) || error.code !== 'RUNTIME.DECODE_FAILED') return error;
  const failure = runtimeError(
    error.code,
    `${error.message} The write was stored, so do not repeat it.`,
    { ...error.details, write: 'applied' },
  );
  return Object.assign(
    failure,
    { cause: error.cause },
    'nextActions' in error ? { nextActions: error.nextActions } : {},
  );
}

const databaseAnswersToWrites = new WeakSet<object>();

/** Records that `row` is the database's own answer to a write, which a row that a middleware supplied is not. The row itself stays as it is, because the application's middleware sees it too. */
export function recordDatabaseAnswerToWrite(row: unknown): void {
  if (typeof row === 'object' && row !== null) databaseAnswersToWrites.add(row);
}

/** Whether `recordDatabaseAnswerToWrite` was called with this same object, so that the write it answers was sent. */
export function isDatabaseAnswerToWrite(row: unknown): boolean {
  return typeof row === 'object' && row !== null && databaseAnswersToWrites.has(row);
}
