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
   * Returns the requirements of Prisma and the contract that the introspected database does not meet. If there are any, the family's `verifySchema` fails with `CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED`, whatever the control policy or strictness. A target that implements this must also make its runner refuse such a database before it runs any contract space. The CLI assumes that it does: after this failure it does not suggest `db update` or another command that changes the database, because the runner would refuse to run it.
   */
  readonly databaseCapabilitiesNotProvided?: MongoDatabaseCapabilitiesNotProvidedFn;
}
