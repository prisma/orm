import { type } from 'arktype';

/** What `ops.source.json` holds: the `migration.ts` that `ops.json` was written from, and the hash of the migration written then. */
export interface OpsSource {
  readonly migrationHash: string;
  readonly migrationTs: string;
}

export interface OpsSourceDocumentV1 extends OpsSource {
  readonly formatVersion: 1;
}

const OpsSourceDocumentV1Schema = type({
  formatVersion: '1',
  migrationHash: 'string',
  migrationTs: 'string',
});

/** What a version 1 `ops.source.json` holds, or `undefined` when it holds none. A field the format does not define is ignored. */
export function parseOpsSourceV1(document: unknown): OpsSource | undefined {
  const parsed = OpsSourceDocumentV1Schema(document);
  if (parsed instanceof type.errors) return undefined;
  return { migrationHash: parsed.migrationHash, migrationTs: parsed.migrationTs };
}

export function printOpsSourceV1(source: OpsSource): OpsSourceDocumentV1 {
  return {
    formatVersion: 1,
    migrationHash: source.migrationHash,
    migrationTs: source.migrationTs,
  };
}
