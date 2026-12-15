import type { ContractSignatureRecord } from '@internal/contract/types';
import { parseSignatureRowSafely } from '@internal/errors/execution';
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
    contractJson: null,
    canonicalVersion: null,
    updatedAt: result.updatedAt instanceof Date ? result.updatedAt : new Date(),
    appTag: null,
    meta: {},
    invariants: result.invariants,
  };
}

export function parseMongoSignatureDocSafely(doc: unknown, space: string): ContractSignatureRecord {
  return parseSignatureRowSafely(doc, parseMongoSignatureDoc, {
    space,
    signatureLocation: MONGO_SIGNATURE_COLLECTION,
  });
}
