import type { CollectionPlanSchemas } from './mongo-collection-plan';
import type { MongoPlannerConflict } from './mongo-planner-conflict';

/**
 * The warning for change stream images that a plan from a database switches off because the contract does not state the setting, so that nobody asked for the change. A contract that states it, or a plan between two contracts, where the setting was removed from one, gives none.
 */
export function imagesSwitchedOffWarnings(
  collection: string,
  { origin, destination }: CollectionPlanSchemas,
): readonly MongoPlannerConflict[] {
  const declared = destination.collection(collection);
  if (
    !origin.fromDatabase ||
    origin.collection(collection)?.options?.changeStreamPreAndPostImages?.enabled !== true ||
    declared === undefined ||
    declared.options?.changeStreamPreAndPostImages !== undefined
  ) {
    return [];
  }
  return [
    {
      kind: 'MIGRATION.CHANGE_STREAM_IMAGES_SWITCHED_OFF',
      summary: `Change stream images are on for collection "${collection}", and this plan switches them off, because the contract does not declare them`,
      why: `Later changes get no images. A change stream that asks for them with "whenAvailable" then gets null, and one that asks with "required" fails. If a program reads them, they have to stay on. With a TypeScript contract, declare \`changeStreamPreAndPostImages: { enabled: true }\` in the \`collectionOptions\` of a model stored in "${collection}", and run \`prisma contract emit\`. A Prisma schema cannot declare it: change this database with \`prisma migration plan\` and \`prisma db migrate\`, which leave the images on, and not with \`prisma db update\`.`,
    },
  ];
}
