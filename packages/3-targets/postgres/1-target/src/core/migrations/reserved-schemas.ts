import { UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { changeInContractSource, type PrismaReservedNames } from '@internal/family-sql/control';
import { APP_UPGRADE_GUIDES_URL } from '@internal/utils/upgrade-guides';
import {
  PRISMA_TABLE_SCHEMAS,
  PRISMA_TABLES_SCHEMA,
  RELEASE_CANDIDATE_PRISMA_TABLES_SCHEMA,
} from '../prisma-tables';
import { resolveDdlSchemaForNamespaceStorage } from './resolve-ddl-schema';

const RESERVED_SCHEMA_WHY = `Prisma keeps its own tables in the schema "${PRISMA_TABLES_SCHEMA}", and the release candidates of Prisma 8 kept them in "${RELEASE_CANDIDATE_PRISMA_TABLES_SCHEMA}". A project's own tables never go in either, so that Prisma's tables are never mixed with them. This command has changed none of the project's tables. If the contract a database is at declares the namespace, do not rename the schema by hand, which would leave the contract signature at a schema that no longer exists: follow the upgrade instructions at ${APP_UPGRADE_GUIDES_URL}, with the Prisma release the project used before. Otherwise, ${changeInContractSource('rename the namespace')}; then run the command again.`;

/** The schemas Prisma keeps its own tables in, or the release candidates of Prisma 8 kept them in, as the namespaces of a contract name them. */
export const POSTGRES_RESERVED_SCHEMAS: PrismaReservedNames = {
  usesIn: (storage) =>
    Object.keys(storage.namespaces)
      .filter((namespaceId) => namespaceId !== UNBOUND_NAMESPACE_ID)
      .map((namespaceId) => ({
        namespaceId,
        schema: resolveDdlSchemaForNamespaceStorage(storage, namespaceId),
      }))
      .filter(({ schema }) => PRISMA_TABLE_SCHEMAS.has(schema))
      .map(({ namespaceId, schema }) => ({
        summary: `Namespace "${namespaceId}" of this contract is the schema "${schema}", which is reserved for Prisma's own tables.`,
        why: RESERVED_SCHEMA_WHY,
        location: { namespaceId },
        meta: { namespaceId, schema },
      })),
};
