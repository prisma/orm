import {
  isPrismaContractSpace,
  isStorageHashHex,
  type LeftoverSignature,
} from '@internal/framework-components/control';
import { hasContractSnapshot } from '../contract-snapshot-store';
import type { ContractSignatureRecordLike } from './signature-types';

/** A signature of a space the project does not have whose contract the repository does not hold. */
export interface OrphanSignature {
  readonly space: string;
  readonly storageHash: string;
}

/** The signatures of spaces that are neither in the aggregate nor the Prisma contract space, sorted by space. */
export interface SignaturesOutsideAggregate {
  /** Signatures of spaces the project used to have: the repository's snapshot store holds the contract each records. The next signature write removes them. */
  readonly leftover: readonly LeftoverSignature[];
  /** Signatures whose contract the repository never held, or no longer does: another version of the project may be using the database, or the snapshot is missing. */
  readonly orphan: readonly OrphanSignature[];
}

/**
 * Sorts the database's signatures of spaces outside the aggregate into leftover and orphan ones. Every command that reads signatures decides it here, so `db verify`, `db init`, `db update`, `db migrate` and `db sign` agree.
 */
export async function signaturesOutsideAggregate(input: {
  readonly aggregate: {
    readonly app: { readonly spaceId: string };
    readonly extensions: readonly { readonly spaceId: string }[];
  };
  readonly signatures: ReadonlyMap<string, ContractSignatureRecordLike>;
  readonly migrationsDir: string;
}): Promise<SignaturesOutsideAggregate> {
  const { aggregate, signatures, migrationsDir } = input;
  const spaceIds = new Set([
    aggregate.app.spaceId,
    ...aggregate.extensions.map(({ spaceId }) => spaceId),
  ]);
  const outside = [...signatures]
    .filter(([space]) => !spaceIds.has(space) && !isPrismaContractSpace(space))
    .sort(([a], [b]) => a.localeCompare(b));
  const leftover: LeftoverSignature[] = [];
  const orphan: OrphanSignature[] = [];
  for (const [space, { storageHash }] of outside) {
    const held =
      isStorageHashHex(storageHash) && (await hasContractSnapshot(migrationsDir, storageHash));
    (held ? leftover : orphan).push({ space, storageHash });
  }
  return { leftover, orphan };
}
