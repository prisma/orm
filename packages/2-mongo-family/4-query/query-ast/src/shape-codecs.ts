import { type RuntimeErrorEnvelope, runtimeError } from '@internal/framework-components/runtime';
import type { MongoCodecLookup } from './execution-context';
import type { MongoFieldShape, MongoResultShape } from './result-shape';

/** The refusal of a field whose codec the client does not have. */
export function shapeCodecMissing(
  codecId: string,
  collection: string,
  path: string,
): RuntimeErrorEnvelope {
  return runtimeError(
    'RUNTIME.CODEC_DESCRIPTOR_MISSING',
    `No codec is registered for codecId '${codecId}', which field ${path} in collection '${collection}' uses. Pass the extension that provides the codec to the client.`,
    { codecId, collection, path },
  );
}

/** Refuses a shape that names a codec the client does not have. Call it before a command is sent, so that a write is not applied and then fails to be read. */
export function assertShapeCodecs(
  shape: MongoResultShape,
  codecs: MongoCodecLookup,
  collection: string,
): void {
  function visit(field: MongoFieldShape, path: string): void {
    switch (field.kind) {
      case 'leaf':
        if (!codecs.has(field.codecId)) throw shapeCodecMissing(field.codecId, collection, path);
        return;
      case 'array':
        visit(field.element, path);
        return;
      case 'document':
        visitFields(field.fields, field.row ? '' : `${path}.`);
        return;
      case 'unknown':
        return;
      default:
        field satisfies never;
    }
  }
  function visitFields(fields: Readonly<Record<string, MongoFieldShape>>, prefix: string): void {
    for (const [name, field] of Object.entries(fields)) visit(field, `${prefix}${name}`);
  }
  if (shape.kind === 'document') visitFields(shape.fields, '');
}
