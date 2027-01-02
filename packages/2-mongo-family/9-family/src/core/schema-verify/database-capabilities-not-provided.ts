import type {
  DatabaseCapabilitiesNotProvided,
  DiffableNode,
} from '@internal/framework-components/control';
import type { MongoContract } from '@internal/mongo-contract';
import type { MongoSchemaIR } from '@internal/mongo-schema-ir';

export const VERIFY_CODE_DATABASE_CAPABILITIES_NOT_PROVIDED =
  'CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED';

/** Returns the requirements of Prisma and `contract` that the database behind `schema` does not meet, or `undefined` when it meets them all. */
export type MongoDatabaseCapabilitiesNotProvidedFn = (input: {
  readonly contract: MongoContract;
  readonly schema: MongoSchemaIR;
}) => DatabaseCapabilitiesNotProvided | undefined;

/** Stands as the expected node of the issue that reports a refused database. The issue needs one: an issue without an expected node counts as an extra, and verification across contract spaces drops extras. */
export class DatabaseCapabilitiesNode implements DiffableNode {
  readonly nodeKind = 'database-capabilities';
  readonly id = 'requiredCapabilities';

  constructor() {
    Object.freeze(this);
  }

  isEqualTo(other: DiffableNode): boolean {
    return other.nodeKind === this.nodeKind;
  }

  children(): readonly DiffableNode[] {
    return [];
  }
}
