import { type CliStructuredError, errorPrismaSpaceBehind } from '@internal/errors/control';
import { isPrismaSpace, PRISMA_SPACE_ID } from '@internal/framework-components/control';
import {
  PRISMA_COLLECTION_NAMES,
  PRISMA_SPACE_SIGNATURE_FIELDS,
  RELEASE_CANDIDATE_COLLECTION_NAME,
} from '@internal/target-mongo/prisma-collections';
import type { Db, Document } from 'mongodb';

/**
 * How far the move out of a release candidate's `_prisma_migrations` got: `not-started` when no run has created `prisma_signatures` as Prisma's first migration does, `stopped-part-way` when a run created it and stopped before it finished.
 */
export type MoveProgress = 'not-started' | 'stopped-part-way';

const SIGNATURE_FIELD_TYPES: Readonly<
  Record<(typeof PRISMA_SPACE_SIGNATURE_FIELDS)[number], string>
> = {
  _id: 'string',
  storageHash: 'string',
  profileHash: 'string',
  invariants: 'array',
};

/** Whether a `listCollections` entry is `prisma_signatures` as Prisma's first migration creates it, or as a later release of this major widened it: its validator declares the fields every release reads the Prisma space's document through, with their types. */
function hasPrismaSignaturesForm(info: Document): boolean {
  const properties = ['options', 'validator', '$jsonSchema', 'properties'].reduce<unknown>(
    (value, key) =>
      typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined,
    info,
  );
  if (typeof properties !== 'object' || properties === null) return false;
  return PRISMA_SPACE_SIGNATURE_FIELDS.every((field) => {
    const declared: unknown = Reflect.get(properties, field);
    return (
      typeof declared === 'object' &&
      declared !== null &&
      Reflect.get(declared, 'bsonType') === SIGNATURE_FIELD_TYPES[field]
    );
  });
}

/**
 * Whether the records are still in a release candidate's `_prisma_migrations`, wholly or after a move that stopped part way, and if so how far the move got. MongoDB commits each command of the `_prisma` space's first migration as it runs; the move has finished once `prisma_signatures` holds the `_prisma` space's document, which only the runner writes, after the migration drops `_prisma_migrations`. A `_prisma_migrations` seen after that was created again by a release candidate's tool, which creates it on its first write, and holds nothing this release reads.
 *
 * The collections are listed without `authorizedCollections`, so a role that may not list them all fails instead of taking one as missing.
 */
export async function releaseCandidateMoveProgress(db: Db): Promise<MoveProgress | undefined> {
  const listed = await db
    .listCollections({
      name: { $in: [PRISMA_COLLECTION_NAMES.signatures, RELEASE_CANDIDATE_COLLECTION_NAME] },
    })
    .toArray();
  const signatures = listed.find(({ name }) => name === PRISMA_COLLECTION_NAMES.signatures);
  if (signatures !== undefined) {
    const prismaSpaceSigned = await db
      .collection<{ _id: string }>(PRISMA_COLLECTION_NAMES.signatures)
      .countDocuments({ _id: PRISMA_SPACE_ID }, { limit: 1 });
    if (prismaSpaceSigned > 0) return undefined;
  }
  if (!listed.some(({ name }) => name === RELEASE_CANDIDATE_COLLECTION_NAME)) return undefined;
  return signatures !== undefined && hasPrismaSignaturesForm(signatures)
    ? 'stopped-part-way'
    : 'not-started';
}

const PRISMA_COLLECTIONS = `${PRISMA_COLLECTION_NAMES.signatures}, ${PRISMA_COLLECTION_NAMES.config} and ${PRISMA_COLLECTION_NAMES.ledger}`;

/**
 * `CONTRACT.PRISMA_SPACE_BEHIND` for a release candidate's `_prisma_migrations` still there while the move out of it has not finished. Its `situation` is the one place MongoDB names this case in `--json` output.
 */
export function errorReleaseCandidateCollectionLeft(progress: MoveProgress): CliStructuredError {
  const left = `the collection ${RELEASE_CANDIDATE_COLLECTION_NAME}`;
  const why =
    progress === 'not-started'
      ? `They are in ${left}, where the release candidates of Prisma 8 kept them. This release keeps them in the collections ${PRISMA_COLLECTIONS}, so it cannot read which contract the database matches until they are brought up to date.`
      : `They were being moved from ${left}, where the release candidates of Prisma 8 kept them, into the collections ${PRISMA_COLLECTIONS}, and the move stopped part way, so this release cannot read which contract the database matches until it has finished.`;
  return errorPrismaSpaceBehind({
    why,
    meta: { spaceId: PRISMA_SPACE_ID, situation: 'releaseCandidateSchema' },
  });
}

/** Throws `CONTRACT.PRISMA_SPACE_BEHIND` when the records are still in a release candidate's `_prisma_migrations`, unless the read is of the Prisma space, whose own document and ledger the first migration reads to find it has not run. */
export async function ensureRecordsMoved(db: Db, space: string | undefined): Promise<void> {
  if (space !== undefined && isPrismaSpace(space)) return;
  const progress = await releaseCandidateMoveProgress(db);
  if (progress !== undefined) throw errorReleaseCandidateCollectionLeft(progress);
}
