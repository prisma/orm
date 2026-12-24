import { type } from 'arktype';
import { type OpsSource, type OpsSourceDocumentV1, parseOpsSourceV1, printOpsSourceV1 } from './v1';

export type OpsSourceDocument = OpsSourceDocumentV1;

const NewerDocumentSchema = type({ formatVersion: 'number.integer > 1' });

/**
 * What an `ops.source.json` holds: `'newer'` for one in a format version of a later release, `'damaged'` for one that is in no format version. The other stored files refuse a newer version; this one does not, because a reader that ignores it runs the same operations.
 */
export function parseOpsSourceDocument(document: unknown): OpsSource | 'newer' | 'damaged' {
  if (NewerDocumentSchema.allows(document)) return 'newer';
  return parseOpsSourceV1(document) ?? 'damaged';
}

/** The `ops.source.json` document this release writes for `source`. */
export function printOpsSourceDocument(source: OpsSource): OpsSourceDocument {
  return printOpsSourceV1(source);
}
