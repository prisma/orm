import type {
  ContractSerializer,
  MigratableTargetDescriptor,
  SchemaVerifier,
} from '@internal/framework-components/control';
import type { MongoContract } from '@internal/mongo-contract';
import type { MongoSchemaIR } from '@internal/mongo-schema-ir';
import type { MongoControlFamilyInstance } from './control-instance';
import type { MongoDatabaseCapabilitiesNotProvidedFn } from './schema-verify/database-capabilities-not-provided';

/**
 * Mongo target control descriptor type. Extends the framework's
 * `MigratableTargetDescriptor` with two named SPI properties next to
 * the existing `migrations` capability:
 *
 * - `contractSerializer` — JSON to class boundary for Mongo contracts.
 * - `schemaVerifier` — per-target verifier walking the family contract
 *   against `MongoSchemaIR`.
 *
 * The descriptor itself is the aggregator; no extra `Target<TContract,
 * TSchema>` interface is introduced.
 */
export interface MongoControlTargetDescriptor<TContract extends MongoContract = MongoContract>
  extends MigratableTargetDescriptor<'mongo', 'mongo', MongoControlFamilyInstance> {
  readonly contractSerializer: ContractSerializer<TContract>;
  readonly schemaVerifier: SchemaVerifier<TContract, MongoSchemaIR>;
  /**
   * What the introspected database does not provide of what Prisma and the contract require of it. The family's `verifySchema` fails on it with `CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED`, and no control policy or strictness relaxes it. A target that implements it must also refuse the same database in its runner before any space runs, because the CLI then gives no advice that would change the database.
   */
  readonly databaseCapabilitiesNotProvided?: MongoDatabaseCapabilitiesNotProvidedFn;
}
