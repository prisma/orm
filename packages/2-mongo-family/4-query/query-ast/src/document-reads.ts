import { isRuntimeError, runtimeError } from '@internal/framework-components/runtime';
import type { NextAction } from '@internal/utils/structured-error';
import type { MongoCodecLookup } from './execution-context';
import type { MongoFieldShape, MongoResultShape } from './result-shape';

const CODEC_MISSING_ACTIONS: readonly NextAction[] = [
  {
    kind: 'edit-file',
    label: 'When you create the client, pass it the extension that provides this codec',
  },
  {
    kind: 'edit-file',
    label:
      'Or leave the field out of the result: with select on the ORM client, or with project in a pipeline',
  },
];

/** Refuses a shape that names a codec the client does not have. Call it before the command is sent, so that no write is stored whose result cannot be read. */
export function assertShapeCodecsRegistered(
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
      const failure = runtimeError(
        'RUNTIME.CODEC_DESCRIPTOR_MISSING',
        `No codec is registered for codecId '${codecId}', which field ${path} in collection '${owner}' uses.`,
        { codecId, collection: owner, path },
      );
      throw Object.assign(failure, { nextActions: CODEC_MISSING_ACTIONS });
    }
  }
  if (shape.kind === 'document') visitFields(shape.fields, collection, '');
}

/** Adds to a decode failure that the write which returned the document took effect, so that the caller does not repeat it. Any other error is returned as it is. */
export function addWriteAppliedToDecodeFailure(error: unknown): unknown {
  if (!isRuntimeError(error) || error.code !== 'RUNTIME.DECODE_FAILED') return error;
  const failure = runtimeError(
    error.code,
    `${error.message} The write took effect, so do not repeat it.`,
    { ...error.details, write: 'applied' },
  );
  return Object.assign(
    failure,
    { cause: error.cause },
    'nextActions' in error ? { nextActions: error.nextActions } : {},
  );
}

const writeResultsFromDriver = new WeakSet<object>();

/** Remembers that the driver returned `row` as the result of a write, and not a middleware that answered in its place. The row itself gets no mark, because the application's middleware would see it. */
export function rememberWriteResultFromDriver(row: unknown): void {
  if (typeof row === 'object' && row !== null) writeResultsFromDriver.add(row);
}

/** Whether `row` is an object that was given to `rememberWriteResultFromDriver`, so that the write reached the driver. It is forgotten then, because a middleware can keep the row and answer a later write with it. A copy of the row is not recognized. */
export function takeWriteResultFromDriver(row: unknown): boolean {
  return typeof row === 'object' && row !== null && writeResultsFromDriver.delete(row);
}
