import type {
  DatabaseCapabilitiesNotProvided,
  DiffableNode,
} from '@internal/framework-components/control';
import type { MongoContract } from '@internal/mongo-contract';
import type { MongoSchemaIR } from '@internal/mongo-schema-ir';

/** The code of a verification that failed because of the database's version. */
export const VERIFY_CODE_DATABASE_CAPABILITIES_NOT_PROVIDED =
  'CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED';

/** What the introspected `schema` shows its database does not provide of what Prisma and `contract` require, or `undefined` when it provides it all. */
export type MongoDatabaseCapabilitiesNotProvidedFn = (input: {
  readonly contract: MongoContract;
  readonly schema: MongoSchemaIR;
}) => DatabaseCapabilitiesNotProvided | undefined;

/** The subject of the issue that reports a database refused for its version. The issue holds only this expected side: one with no expected node is an extra, which a check across contract spaces drops. */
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
