import type { ContractSignatureRecord } from '@internal/contract/types';
import { parseSignatureRowSafely } from '@internal/errors/execution';
import type { UnfinishedMigrationRead } from '@internal/family-mongo/control-adapter';
import { PRISMA_COLLECTION_NAMES } from '@internal/target-mongo/prisma-collections';
import { type } from 'arktype';
import { mongoAdapterError } from './errors';

export const MONGO_SIGNATURE_COLLECTION = PRISMA_COLLECTION_NAMES.signatures;
export const MONGO_LEDGER_COLLECTION = PRISMA_COLLECTION_NAMES.ledger;
export const MONGO_DATABASE_CONFIG_LOCATION = `the collection ${PRISMA_COLLECTION_NAMES.config}`;

/** A document of `prisma_signatures`, read through the fields every release reads the Prisma contract space's document through; `updatedAt` is taken when it is a date, so a later major that changes it does not break the read. */
const MongoSignatureDocSchema = type({
  _id: 'string',
  storageHash: 'string',
  profileHash: 'string',
  invariants: type('string').array(),
  'updatedAt?': 'unknown',
  '+': 'delete',
});

export function parseMongoSignatureDoc(doc: unknown): ContractSignatureRecord {
  const result = MongoSignatureDocSchema(doc);
  if (result instanceof type.errors) {
    throw mongoAdapterError(
      'CONTRACT.SIGNATURE_ROW_CORRUPT',
      `Invalid contract signature document on ${MONGO_SIGNATURE_COLLECTION}: ${result.summary}`,
      { meta: { collection: MONGO_SIGNATURE_COLLECTION, detail: result.summary } },
    );
  }
  return {
    storageHash: result.storageHash,
    profileHash: result.profileHash,
    updatedAt: result.updatedAt instanceof Date ? result.updatedAt : new Date(),
    invariants: result.invariants,
  };
}

export function parseMongoSignatureDocSafely(doc: unknown, space: string): ContractSignatureRecord {
  return parseSignatureRowSafely(doc, parseMongoSignatureDoc, {
    space,
    signatureLocation: MONGO_SIGNATURE_COLLECTION,
  });
}

/** The form in which this release writes the record of an unfinished migration. Every form keeps `form`, `run` and `signedAt`, so an earlier release can tell whose the record is, whether it is still in force, and that it cannot read the rest. */
export const UNFINISHED_MIGRATION_FORM = 1;

const UnfinishedMigrationSchema = type({
  run: 'string',
  migration: { name: 'string', from: 'string', to: 'string' },
  operations: type({
    id: 'string',
    hash: 'string',
    commands: type({
      kind: 'string',
      'collection?': 'string',
      'to?': 'string',
      'copiesInto?': {
        stage: "'$out' | '$merge'",
        collection: 'string',
        'database?': 'string',
      },
    }).array(),
    unchecked: 'boolean',
  }).array(),
  collections: type({ name: 'string', uuid: 'string | null' }).array(),
  '+': 'delete',
});

function fieldOf(value: unknown, field: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, field) : undefined;
}

/** The record of an unfinished migration that is in force. One whose `signedAt` is not the document's `updatedAt` is not: a release that does not know the field leaves it when it writes the signature. */
function recordInForce(doc: unknown): unknown {
  const record = fieldOf(doc, 'unfinishedMigration');
  const signedAt = fieldOf(record, 'signedAt');
  const updatedAt = fieldOf(doc, 'updatedAt');
  return signedAt instanceof Date &&
    updatedAt instanceof Date &&
    signedAt.getTime() === updatedAt.getTime()
    ? record
    : undefined;
}

/** The run that owns the record of a signature document, or `null` when it has none in force. */
export function recordOwnerOf(doc: unknown): string | null {
  const record = recordInForce(doc);
  if (record === undefined) return null;
  const run = fieldOf(record, 'run');
  return typeof run === 'string' ? run : '';
}

export function parseUnfinishedMigration(doc: unknown): UnfinishedMigrationRead {
  const record = recordInForce(doc);
  if (record === undefined) return { kind: 'none' };
  if (fieldOf(record, 'form') !== UNFINISHED_MIGRATION_FORM) return { kind: 'laterForm' };
  const result = UnfinishedMigrationSchema(record);
  if (result instanceof type.errors) {
    throw mongoAdapterError(
      'CONTRACT.SIGNATURE_ROW_CORRUPT',
      `Invalid record of an unfinished migration on ${MONGO_SIGNATURE_COLLECTION}: ${result.summary}`,
      { meta: { collection: MONGO_SIGNATURE_COLLECTION, detail: result.summary } },
    );
  }
  return { kind: 'found', unfinished: result };
}
