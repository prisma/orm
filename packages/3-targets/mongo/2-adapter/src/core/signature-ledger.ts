import type { ContractSignatureRecord } from '@internal/contract/types';
import { parseSignatureRowSafely } from '@internal/errors/execution';
import type { OperationProgress } from '@internal/family-mongo/control-adapter';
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

/** The optional field of a signature document that holds what has finished of an unfinished migration. */
const MongoProgressSchema = type({
  run: 'string',
  signedAt: 'Date',
  migration: { name: 'string', from: 'string', to: 'string' },
  operations: type({ id: 'string', commands: 'unknown[]', unchecked: 'boolean' }).array(),
  collections: type({ name: 'string', uuid: 'string' }).array(),
});

/** The record of finished operations of a signature document, or `undefined` when it has none, or one from before the signature was last written: a release that does not know the field leaves it when it writes the signature. */
export function parseMongoProgress(doc: unknown): OperationProgress | undefined {
  if (typeof doc !== 'object' || doc === null) return undefined;
  const stored: unknown = Reflect.get(doc, 'progress');
  if (stored === undefined || stored === null) return undefined;
  const result = MongoProgressSchema(stored);
  if (result instanceof type.errors) {
    throw mongoAdapterError(
      'CONTRACT.SIGNATURE_ROW_CORRUPT',
      `Invalid record of finished operations on ${MONGO_SIGNATURE_COLLECTION}: ${result.summary}`,
      { meta: { collection: MONGO_SIGNATURE_COLLECTION, detail: result.summary } },
    );
  }
  const updatedAt: unknown = Reflect.get(doc, 'updatedAt');
  if (!(updatedAt instanceof Date) || updatedAt.getTime() !== result.signedAt.getTime()) {
    return undefined;
  }
  const { run, migration, operations, collections } = result;
  return { run, migration, operations, collections };
}
