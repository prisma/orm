import { type OpsSource, type OpsSourceDocumentV1, parseOpsSourceV1, printOpsSourceV1 } from './v1';

export type OpsSourceDocument = OpsSourceDocumentV1;

/**
 * What an `ops.source.json` holds, or `undefined` for one this release cannot read, a newer format version included. The other stored files refuse a newer version; this one does not, because a reader that ignores it runs the same operations.
 */
export function parseOpsSourceDocument(document: unknown): OpsSource | undefined {
  return parseOpsSourceV1(document);
}

/** The `ops.source.json` document this release writes for `source`. */
export function printOpsSourceDocument(source: OpsSource): OpsSourceDocument {
  return printOpsSourceV1(source);
}
