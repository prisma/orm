import { mongoTargetDescriptor } from '@internal/target-mongo/control';
import type { Db, Document } from 'mongodb';

interface ValidatorStep {
  readonly command: {
    readonly kind: string;
    readonly collection: string;
    readonly validator: Document;
    readonly validationLevel: 'strict';
    readonly validationAction: 'error';
  };
}

/** Creates Prisma's own collections with the validators the migrations of the Prisma contract space give them. */
export async function createPrismaCollections(db: Db): Promise<void> {
  const migrations = mongoTargetDescriptor.contractSpace?.migrations ?? [];
  for (const op of migrations.flatMap(({ ops }) => ops)) {
    const [step] = (op as { readonly execute?: readonly ValidatorStep[] }).execute ?? [];
    if (step === undefined) continue;
    const { kind, collection, validator, validationLevel, validationAction } = step.command;
    if (kind === 'createCollection') {
      await db.createCollection(collection, { validator, validationLevel, validationAction });
    }
    if (kind === 'collMod') {
      await db.command({ collMod: collection, validator, validationLevel, validationAction });
    }
  }
}
