import { mongoTargetDescriptor } from '@internal/target-mongo/control';
import type { Db, Document } from 'mongodb';

interface CreateCollectionStep {
  readonly command: {
    readonly kind: string;
    readonly collection: string;
    readonly validator: Document;
    readonly validationLevel: 'strict';
    readonly validationAction: 'error';
  };
}

/** Creates Prisma's own collections as the first migration of the Prisma contract space creates them. */
export async function createPrismaCollections(db: Db): Promise<void> {
  const [first] = mongoTargetDescriptor.contractSpace?.migrations ?? [];
  for (const op of first?.ops ?? []) {
    const [step] = ((op as { readonly execute?: readonly CreateCollectionStep[] }).execute ??
      []) as readonly CreateCollectionStep[];
    if (step?.command.kind !== 'createCollection') continue;
    const { collection, validator, validationLevel, validationAction } = step.command;
    await db.createCollection(collection, { validator, validationLevel, validationAction });
  }
}
