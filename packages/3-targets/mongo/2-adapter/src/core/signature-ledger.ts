import type { ContractSignatureRecord } from '@internal/contract/types';
import { parseSignatureRowSafely } from '@internal/errors/execution';
import { type } from 'arktype';
import { mongoAdapterError } from './errors';

export const COLLECTION = '_prisma_migrations';
export const MONGO_SIGNATURE_COLLECTION = COLLECTION;
export const MONGO_LEDGER_COLLECTION = `_prisma_migrations ledger documents in ${COLLECTION}`;

const MongoSignatureDocSchema = type({
  space: 'string',
  storageHash: 'string',
  profileHash: 'string',
  'contractJson?': 'unknown | null',
  'canonicalVersion?': 'number | null',
  'updatedAt?': 'Date',
  'appTag?': 'string | null',
  'meta?': type({ '[string]': 'unknown' }).or('null'),
  'invariants?': type('string').array(),
  '+': 'delete',
});

export function parseMongoSignatureDoc(doc: unknown): ContractSignatureRecord {
  const result = MongoSignatureDocSchema(doc);
  if (result instanceof type.errors) {
    throw mongoAdapterError(
      'CONTRACT.SIGNATURE_ROW_CORRUPT',
      `Invalid contract signature document on ${COLLECTION}: ${result.summary}`,
      { meta: { collection: COLLECTION, detail: result.summary } },
    );
  }
  return {
    storageHash: result.storageHash,
    profileHash: result.profileHash,
    contractJson: result.contractJson ?? null,
    canonicalVersion: result.canonicalVersion ?? null,
    updatedAt: result.updatedAt ?? new Date(),
    appTag: result.appTag ?? null,
    meta: result.meta ?? {},
    invariants: result.invariants ?? [],
  };
}

export function parseMongoSignatureDocSafely(doc: unknown, space: string): ContractSignatureRecord {
  return parseSignatureRowSafely(doc, parseMongoSignatureDoc, {
    space,
    signatureLocation: MONGO_SIGNATURE_COLLECTION,
  });
}
